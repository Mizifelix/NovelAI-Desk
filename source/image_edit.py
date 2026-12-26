"""NovelAI image inputs are transient; only parameters and ancestry are archived."""
import base64
import io
import math

from PIL import Image, ImageChops, ImageFilter, ImageOps


UPSCALE_URL = 'https://image.novelai.net/ai/upscale'
DIRECTOR_URL = 'https://image.novelai.net/ai/augment-image'
DIRECTOR_TOOLS = {
    'bg-removal': '去背景', 'lineart': '提取线稿', 'sketch': '转草图',
    'colorize': '智能上色', 'emotion': '换表情', 'declutter': '去文字与杂物',
}
DIRECTOR_EMOTIONS = {
    'happy': '开心', 'sad': '难过', 'angry': '生气', 'scared': '害怕',
    'surprised': '惊讶', 'tired': '疲惫', 'excited': '兴奋', 'nervous': '紧张',
    'thinking': '思考', 'confused': '困惑', 'shy': '害羞', 'disgusted': '厌恶',
    'smug': '得意', 'bored': '无聊', 'laughing': '大笑', 'irritated': '烦躁',
    'aroused': '心动脸红', 'embarrassed': '窘迫', 'love': '爱慕', 'worried': '担忧',
    'playful': '调皮', 'determined': '认真坚定', 'neutral': '平静',
}
UPSCALE_LIMIT = 1024 * 1024
# Match the Director Tools upload window, including the site's 2,000-pixel margin.
DIRECTOR_MIN_PIXELS = 832 * 1216
DIRECTOR_MAX_PIXELS = 3 * 1024 * 1024 - 2000
DIRECTOR_BUDGET_MODES = ('original', 'saver')
DIRECTOR_SAVER_PIXELS = 1024 * 1024
EMPTY_MASK = '请先在画布上涂抹需要重绘的区域'


def align_dimension(n):
    # Match Math.round in the editor, including ties (1440 -> 1472).
    return max(64, min(2048, (int(n) + 32) // 64 * 64))


def align_size(width, height):
    return align_dimension(width), align_dimension(height)


def _validate_feather(radius):
    if type(radius) is not int or radius not in (0, 4, 10):
        raise ValueError('蒙版边缘柔化仅支持 0、4 或 10 像素')
    return radius


def settings(draft):
    edit = draft.get('image_edit')
    if edit is None:
        return None
    if not isinstance(edit, dict):
        raise ValueError('改图参数须为对象')
    mode = edit.get('mode')
    if mode in (None, '', 'generate'):
        return None
    if mode not in ('img2img', 'infill'):
        raise ValueError('请选择图生图或局部重绘')
    infill = mode == 'infill'
    strength = (edit.get('inpaintImg2ImgStrength', edit.get('strength', 1.0)) if infill
                else edit.get('strength', .7))
    noise = edit.get('noise', 0.0)
    upper = 1.0 if infill else .99
    if type(strength) not in (float, int) or not .01 <= strength <= upper:
        raise ValueError(f'重绘强度范围 0.01–{upper:.2f}')
    if type(noise) not in (float, int) or not 0 <= noise <= .99:
        raise ValueError('额外噪声范围 0–0.99')
    result = dict(mode=mode, source_image_id=edit.get('source_image_id'),
                  strength=float(strength), noise=float(noise))
    if infill:
        keep = edit.get('add_original_image', True)
        if type(keep) is not bool:
            raise ValueError('保持原图未涂抹区域一致须为布尔值')
        result.update(add_original_image=keep, inpaintImg2ImgStrength=float(strength),
                      mask_feather=_validate_feather(edit.get('mask_feather', 0)))
    elif 'extra_noise_seed' in edit:
        seed = edit['extra_noise_seed']
        if type(seed) is not int or not 0 <= seed < 2**32:
            raise ValueError('额外噪声 Seed 范围 0–4294967295')
        result['extra_noise_seed'] = seed
    return result


def decode(value):
    if value.startswith('data:'):
        value = value.split(',', 1)[-1]
    return base64.b64decode(value, validate=True)


def png(image):
    output = io.BytesIO()
    image.info.clear()  # Do not send embedded prompts, EXIF or gallery records.
    image.save(output, 'PNG')
    return base64.b64encode(output.getvalue()).decode('ascii')


def _resized_png(original, size):
    image = original.convert('RGBA' if original.has_transparency_data else 'RGB')
    if image.size != size:
        image = image.resize(size, Image.Resampling.LANCZOS)
    return png(image)


def image_png(data, size):
    with Image.open(io.BytesIO(data)) as original:
        ImageOps.exif_transpose(original, in_place=True)
        return _resized_png(original, size)


def mask_png(encoded, size, mask_feather=0):
    _validate_feather(mask_feather)
    if not encoded:
        raise ValueError(EMPTY_MASK)
    with Image.open(io.BytesIO(decode(encoded))) as image:
        if image.has_transparency_data:
            rgba = image.convert('RGBA')
            black = Image.new('L', image.size)
            black.paste(rgba.convert('L'), mask=rgba.getchannel('A'))
            image = black
        mask = image.convert('L').point(lambda x: 255 if x >= 128 else 0)
        bounds = mask.getbbox()
        if not bounds:
            raise ValueError(EMPTY_MASK)
        if mask.size != size:
            scaled = mask.resize(size, Image.Resampling.NEAREST)
            if not scaled.getbbox():
                # Even a single painted pixel must survive a reduction.
                y = bounds[1]
                x = mask.crop((0, y, mask.width, y + 1)).getbbox()[0]
                scaled.putpixel((x * size[0] // mask.width, y * size[1] // mask.height), 255)
            mask = scaled
        if mask_feather:
            soft = mask.filter(ImageFilter.GaussianBlur(mask_feather))
            if soft.getextrema()[1] < 128:
                # A fine stroke can vanish entirely under a wide blur. Keep its core.
                soft.paste(255, mask=mask)
            mask = soft
        return png(mask)


def apply_edit(request, draft):
    options = settings(draft)
    if not options:
        return request
    edit = draft['image_edit']
    if not edit.get('image'):
        raise ValueError('请先选择改图底图')
    request['action'] = options['mode']
    params = request['parameters']
    size = params['width'], params['height']
    params.update(image=image_png(decode(edit['image']), size),
                  strength=options['strength'], noise=options['noise'],
                  extra_noise_seed=options.get('extra_noise_seed', params['seed']))
    if options['mode'] == 'infill':
        request['model'] += '-inpainting'
        params.update(mask=mask_png(edit.get('mask'), size, options['mask_feather']),
                      add_original_image=options['add_original_image'],
                      inpaintImg2ImgStrength=options['strength'])
        if options['strength'] < 1:
            # The inpainting backend reads the partial redraw from img2img.
            params['img2img'] = dict(strength=options['strength'], color_correct=True)
            if options['noise']:
                params['img2img'].update(noise=options['noise'], extra_noise_seed=params['extra_noise_seed'])
    return request


def strip_input_pixels(snapshot):
    # Imported snapshots may predate the transient image inputs.
    request = snapshot.get('request')
    for fields in (snapshot, snapshot.get('image_edit'), request, request.get('parameters') if request else None):
        if fields is None:
            continue
        for key in ('image', 'mask', 'director_reference_images'):
            fields.pop(key, None)


def _director_size(width, height, req_type, budget_mode='original'):
    if not isinstance(req_type, str) or req_type not in DIRECTOR_TOOLS:
        raise ValueError('请选择有效的导演工具')
    if budget_mode not in DIRECTOR_BUDGET_MODES:
        raise ValueError('请选择有效的导演工具档位')
    pixels = width * height
    limit = DIRECTOR_SAVER_PIXELS if budget_mode == 'saver' else DIRECTOR_MAX_PIXELS
    if DIRECTOR_MIN_PIXELS <= pixels <= limit:
        return width, height
    target = DIRECTOR_SAVER_PIXELS if pixels < DIRECTOR_MIN_PIXELS else limit
    ratio = math.sqrt(target / pixels)
    w, h = int(width * ratio), int(height * ratio)
    if not w or not h:
        raise ValueError('底图过于狭长，请裁剪后再使用导演工具')
    return w, min(h, target // w)


def director_payload(image_bytes, req_type, *, prompt='', emotion='', defry=0, budget_mode='original'):
    with Image.open(io.BytesIO(image_bytes)) as original:
        ImageOps.exif_transpose(original, in_place=True)
        width, height = _director_size(*original.size, req_type, budget_mode)
        encoded = _resized_png(original, (width, height))
    payload = dict(req_type=req_type, width=width, height=height, image=encoded)
    if req_type in ('colorize', 'emotion'):
        if type(defry) is not int or not 0 <= defry <= 5:
            raise ValueError('导演工具滑块须为 0–5 的整数')
        if not isinstance(prompt, str):
            raise ValueError('导演工具补充词须为文本')
        extra = prompt.strip()
        if req_type == 'emotion':
            if not isinstance(emotion, str) or emotion not in DIRECTOR_EMOTIONS:
                raise ValueError('请选择有效的表情')
            extra = f'{emotion};;{extra}'
        payload.update(defry=defry, prompt=extra)
    return payload


def director_quote(width, height, req_type, account, budget_mode='original'):
    def estimate(mode):
        w, h = _director_size(width, height, req_type, mode)
        pixels = w * h
        base = max(2, math.ceil(2.951823174884865e-6 * pixels + 5.753298233447344e-7 * pixels * 28))
        if req_type == 'bg-removal':
            price = 3 * base + 5
        elif account and account['active'] and account['tier'] >= 3 and pixels <= DIRECTOR_SAVER_PIXELS:
            price = 0
        else:
            price = base
        return w, h, price

    w, h, price = estimate(budget_mode)
    original_total = price if budget_mode == 'original' else estimate('original')[2]
    saver_total = price if budget_mode == 'saver' else estimate('saver')[2]
    balance = account['anlas'] if account else None
    return dict(known=account is not None, account=account, balance=balance,
                affordable=balance is not None and balance >= price, per_image=price, total=price,
                req_type=req_type, width=width, height=height, input_width=w, input_height=h,
                budget_mode=budget_mode, original_total=original_total, saver_total=saver_total,
                reason='官方导演工具预计点数（最终以 NovelAI 结算为准）')


def pick_bg_removal_primary(entries):
    first_alpha = None
    for entry in entries:
        with Image.open(io.BytesIO(entry[1])) as image:
            if not image.has_transparency_data:
                continue
            if first_alpha is None:
                first_alpha = entry
            red, green, blue, alpha = image.convert('RGBA').split()
            low, high = alpha.getextrema()
            if low < 250 and high > 200 and (ImageChops.difference(red, green).getbbox()
                                            or ImageChops.difference(green, blue).getbbox()):
                return entry
    return first_alpha or entries[0]


def upscale_quote(width, height, scale, account):
    if type(scale) is not int or scale != 2:
        raise ValueError('官方放大仅支持 2×')
    pixels = width * height
    w, h = width, height
    if pixels > UPSCALE_LIMIT:
        ratio = math.sqrt(UPSCALE_LIMIT / pixels)
        w, h = (max(1, min(UPSCALE_LIMIT, int(n * ratio))) for n in (width, height))
    # The standalone 2× upscaler estimates 1 Anlas for inputs up to 1,048,576 pixels.
    price = 1
    balance = account['anlas'] if account else None
    return dict(known=account is not None, account=account, balance=balance,
                affordable=balance is not None and balance >= price, per_image=price, total=price,
                width=width, height=height, input_width=w, input_height=h,
                output_width=w * scale, output_height=h * scale, scale=scale,
                exceeds_limit=pixels > UPSCALE_LIMIT,
                reason='官方放大预计点数（最终以 NovelAI 结算为准）')
