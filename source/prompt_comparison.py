"""Read-only original/AI prompt snapshots for the comparison dialog."""
import copy
import json

from image_prompt_versions import normalized


def read_comparison(store, image_id):
    rows = store.run('SELECT title,snapshot FROM images WHERE id=?', (image_id,))
    if not rows:
        raise ValueError('图片记录不存在')
    state = store.get('image_prompt_versions:' + image_id, None)
    origin = state.get('slot_origin', image_id) if state else image_id
    original = normalized(json.loads(rows[0]['snapshot']), origin)
    working = normalized(store.get('image_draft:' + image_id, original), image_id)
    working.pop('workflow', None)
    if original.get('advanced_prompts_enabled') is False and original.get('core_layout_version') != 1:
        for owner in [original] + original['characters']:
            owner['core'] = {'positive': '', 'negative': '', 'positive_locked': False, 'negative_locked': False}
    ai = copy.deepcopy(working)
    if state is not None:
        ai.update(copy.deepcopy(state['ai']))
        ai = normalized(ai, image_id)
    return {
        'image_id': image_id, 'title': rows[0]['title'],
        'active': 'ai' if state is None else state['active'],
        'revision': 0 if state is None else state['revision'],
        'original': original, 'ai': ai,
    }
