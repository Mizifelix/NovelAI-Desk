"""Local reference assets and NovelAI Precise Reference request parameters."""
import base64
import hashlib
import io
import math
import os
from pathlib import Path
import re
import secrets

from PIL import Image, ImageOps, UnidentifiedImageError


REFERENCE_POINTS = 5
MAX_REFERENCE_BYTES = 50 * 1024 * 1024
REFERENCE_TYPES = ('character', 'style', 'outfit', 'character&style')
REFERENCE_FIELDS = {'id', 'name', 'type', 'strength', 'prefer_same_outfit', 'fidelity', 'enabled'}
V45_BUCKETS = ((1024, 1536), (1536, 1024), (1472, 1472))
V5_BUCKETS = ((256, 4096), (256, 4032), (256, 3968), (256, 3904), (256, 3840), (256, 3776), (256, 3712), (256, 3648), (256, 3584), (256, 3520), (256, 3456), (256, 3392), (256, 3328), (320, 3264), (320, 3200), (320, 3136), (320, 3072), (320, 3008), (320, 2944), (320, 2880), (320, 2816), (320, 2752), (384, 2688), (384, 2624), (384, 2560), (384, 2496), (384, 2432), (384, 2368), (448, 2304), (448, 2240), (448, 2176), (448, 2112), (512, 2048), (512, 1984), (512, 1920), (512, 1856), (576, 1792), (576, 1728), (576, 1664), (640, 1600), (640, 1536), (704, 1472), (704, 1408), (768, 1344), (768, 1280), (832, 1216), (896, 1152), (960, 1088), (1024, 1024), (1088, 960), (1152, 896), (1216, 832), (1280, 768), (1344, 768), (1408, 704), (1472, 704), (1536, 640), (1600, 640), (1664, 576), (1728, 576), (1792, 576), (1856, 512), (1920, 512), (1984, 512), (2048, 512), (2112, 448), (2176, 448), (2240, 448), (2304, 448), (2368, 384), (2432, 384), (2496, 384), (2560, 384), (2624, 384), (2688, 384), (2752, 320), (2816, 320), (2880, 320), (2944, 320), (3008, 320), (3072, 320), (3136, 320), (3200, 320), (3264, 320), (3328, 256), (3392, 256), (3456, 256), (3520, 256), (3584, 256), (3648, 256), (3712, 256), (3776, 256), (3840, 256), (3904, 256), (3968, 256), (4032, 256), (4096, 256))


def supports_precise_reference(model):
    return model.startswith(('nai-diffusion-5-', 'nai-diffusion-4-5-'))


def validate_references(references, model=None):
    if not isinstance(references, list):
        raise ValueError('精确参考须为列表')
    active = {}
    for reference in references:
        if not isinstance(reference, dict) or set(reference) != REFERENCE_FIELDS:
            raise ValueError('精确参考设置不完整')
        if not isinstance(reference['id'], str) or not re.fullmatch(r'[0-9a-f]{64}', reference['id']):
            raise ValueError('参考图片编号无效')
        if not isinstance(reference['name'], str) or reference['type'] not in REFERENCE_TYPES:
            raise ValueError('参考名称或类型无效')
        if type(reference['enabled']) is not bool or type(reference['prefer_same_outfit']) is not bool:
            raise ValueError('参考开关须为布尔值')
        for key in ('strength', 'fidelity'):
            if type(reference[key]) not in (int, float) or not math.isfinite(reference[key]):
                raise ValueError('参考强度须为有限数值')
        if reference['enabled']:
            if model is not None and not supports_precise_reference(model):
                raise ValueError('当前模型不支持精确参考')
            if model is not None and model.startswith('nai-diffusion-4-5-') and reference['type'] == 'outfit':
                raise ValueError('服装参考需要 V5 模型；请切换模型或停用该参考')
            # Older drafts may contain repeats. Charge and send the same unique images.
            active.setdefault(reference['id'], reference)
    return list(active.values())


def merge_references(existing, added):
    """Keep the original position and settings when an image is added again."""
    merged = {}
    for reference in existing:
        key = reference['id']
        if key not in merged or (reference['enabled'] and not merged[key]['enabled']):
            merged[key] = reference
    for reference in added:
        key = reference['id']
        current = merged.setdefault(key, reference)
        if reference['enabled'] and not current['enabled']:
            merged[key] = dict(current, enabled=True)
    return list(merged.values())


def description(reference, model):
    kind = reference['type']
    if not model.startswith('nai-diffusion-5-'):
        return kind
    if kind == 'outfit':
        return 'costume'
    if kind == 'character' and reference['prefer_same_outfit']:
        return 'character_mainoutfit'
    if kind == 'character&style' and not reference['prefer_same_outfit']:
        return 'character&style_anyoutfit'
    return kind


def prepare_image(data, model):
    with Image.open(io.BytesIO(data)) as opened:
        image = ImageOps.exif_transpose(opened).convert('RGBA')
        width, height = image.size
        if model.startswith('nai-diffusion-5-'):
            ratio = math.log(width / height)
            bucket = min(V5_BUCKETS, key=lambda item: abs(ratio - math.log(item[0] / item[1])))
            if image.size == bucket:
                return data
            scale = max(bucket[0] / width, bucket[1] / height)
            resized = (max(math.floor(width * scale + .5), bucket[0]),
                       max(math.floor(height * scale + .5), bucket[1]))
            image = image.resize(resized, Image.Resampling.LANCZOS)
            left, top = (resized[0] - bucket[0]) // 2, (resized[1] - bucket[1]) // 2
            image = image.crop((left, top, left + bucket[0], top + bucket[1]))
        else:
            bucket = min(V45_BUCKETS, key=lambda item: abs(item[0] / item[1] - width / height))
            scale = min(bucket[0] / width, bucket[1] / height)
            resized = (math.floor(width * scale + .5), math.floor(height * scale + .5))
            image = image.resize(resized, Image.Resampling.LANCZOS)
            padded = Image.new('RGB', bucket, 'black')
            padded.paste(image, (math.floor((bucket[0] - resized[0]) / 2 + .5),
                                 math.floor((bucket[1] - resized[1]) / 2 + .5)), image)
            image = padded
        output = io.BytesIO()
        image.save(output, format='PNG')
        return output.getvalue()


class ReferenceImages:
    def __init__(self, root):
        self.root = Path(root) / 'references'

    def path(self, reference_id):
        if not isinstance(reference_id, str) or not re.fullmatch(r'[0-9a-f]{64}', reference_id):
            raise ValueError('参考图片编号无效')
        return self.root / (reference_id + '.png')

    def import_image(self, filename, data):
        if len(data) > MAX_REFERENCE_BYTES:
            raise ValueError('单张参考图片限 50 MB')
        try:
            original = Image.open(io.BytesIO(data), formats=('PNG', 'JPEG', 'WEBP'))
        except UnidentifiedImageError as error:
            raise ValueError('参考图片仅支持 PNG、JPEG 和 WebP，请检查文件是否完好') from error
        with original:
            original.load()
            image = ImageOps.exif_transpose(original).convert('RGBA')
            clean = Image.new('RGBA', image.size)
            clean.paste(image)
            output = io.BytesIO()
            clean.save(output, format='PNG')
        normalized = output.getvalue()
        reference_id = hashlib.sha256(normalized).hexdigest()
        self.root.mkdir(parents=True, exist_ok=True)
        path = self.path(reference_id)
        if not path.exists():
            temporary = path.with_name(reference_id + '.' + secrets.token_hex(8) + '.tmp')
            try:
                temporary.write_bytes(normalized)
                os.replace(temporary, path)
            finally:
                temporary.unlink(missing_ok=True)
        return {'id': reference_id, 'name': Path(filename).name, 'type': 'character&style',
                'strength': 1, 'prefer_same_outfit': True, 'fidelity': 1, 'enabled': True}

    def thumbnails(self, ids):
        if not isinstance(ids, list):
            raise ValueError('参考图片编号须为列表')
        result = {}
        for reference_id in ids:
            path = self.path(reference_id)
            if not path.is_file():
                result[reference_id] = None
                continue
            with Image.open(path) as image:
                image.thumbnail((192, 192), Image.Resampling.LANCZOS)
                output = io.BytesIO()
                image.save(output, format='PNG')
            result[reference_id] = 'data:image/png;base64,' + base64.b64encode(output.getvalue()).decode('ascii')
        return result

    def parameters(self, references, model):
        references = validate_references(references, model)
        if not references:
            return {}
        images = []
        for reference in references:
            path = self.path(reference['id'])
            if not path.is_file():
                raise ValueError('参考图片缺失，请重新导入：' + reference['name'])
            images.append(base64.b64encode(prepare_image(path.read_bytes(), model)).decode('ascii'))
        return {
            'director_reference_images': images,
            'director_reference_descriptions': [
                {'caption': {'base_caption': description(reference, model), 'char_captions': []}, 'legacy_uc': False}
                for reference in references],
            'director_reference_information_extracted': [1 for _ in references],
            'director_reference_strength_values': [reference['strength'] for reference in references],
            'director_reference_secondary_strength_values': [
                0 if model.startswith('nai-diffusion-5-') else 1 - reference['fidelity'] for reference in references],
        }
