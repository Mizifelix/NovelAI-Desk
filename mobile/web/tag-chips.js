const split = text => text.split(/[,，\n]/).map(s => s.trim()).filter(Boolean)

function kind(tag, negative) {
  if (negative) return 'negative'
  if (/^(artist:|by |@)/i.test(tag)) return 'artist'
  if (/[{}[\]]|::/.test(tag)) return 'weight'
  if (/shot|view|angle|close[- ]?up|camera|perspective|focus|pov|lens|portrait/i.test(tag)) return 'camera'
  return 'normal'
}

export function adjust(tag, direction) {
  const numeric = /^(-?\d+(?:\.\d+)?)::(.+?)::$/.exec(tag)
  if (numeric) {
    const weight = Math.round((Number(numeric[1]) + direction * 0.1) * 10) / 10
    return weight === 1 ? numeric[2] : weight + '::' + numeric[2] + '::'
  }
  const [start, end, opposite, last] = direction > 0 ? ['{','}','[',']'] : ['[',']','{','}']
  return tag.startsWith(opposite) && tag.endsWith(last) ? tag.slice(1,-1) : start + tag + end
}

export function mountTags(root, t) {
  const area = root.querySelector('textarea')
  const box = root.querySelector('.chip-box')
  const list = box.querySelector('.chips')
  const input = box.querySelector('input')
  const negative = root.id === 'negative'
  let tags = []
  let editing = -1

  function sync() {
    const words = [...tags]
    if (editing < 0) words.push(input.value)
    else words.splice(editing, 0, input.value)
    area.value = words.filter(Boolean).join(', ')
    area.dispatchEvent(new Event('change', { bubbles: true }))
  }
  function render() {
    list.replaceChildren()
    tags.forEach((tag, i) => {
      const chip = document.createElement('span')
      chip.className = 'chip ' + kind(tag, negative)
      function button(label, hint, action) {
        const el = document.createElement('button')
        el.textContent = label
        el.title = t(hint)
        el.onclick = () => { action(); sync(); render() }
        chip.append(el)
      }
      button('−', 'less', () => tags[i] = adjust(tag, -1))
      button(tag, 'editTag', () => {
        const value = tags.splice(i, 1)[0]
        if (editing >= 0 && editing <= i) i += split(input.value).length
        commit()
        editing = i
        input.value = value
        input.focus()
        input.select()
      })
      button('+', 'more', () => tags[i] = adjust(tag, 1))
      button('×', 'remove', () => {
        tags.splice(i, 1)
        if (editing > i) editing--
      })
      list.append(chip)
    })
  }
  function commit() {
    tags.splice(editing < 0 ? tags.length : editing, 0, ...split(input.value))
    editing = -1
    input.value = ''
    sync()
    render()
  }
  input.addEventListener('keydown', e => {
    if (!e.isComposing && ['Enter', ',', '，'].includes(e.key)) {
      e.preventDefault()
      commit()
    }
  })
  function type(e) {
    if (!e.isComposing && /[,，]/.test(input.value)) commit()
    else sync()
  }
  input.oninput = type
  input.oncompositionend = type
  return chips => {
    area.hidden = chips
    box.hidden = !chips
    tags = split(area.value)
    editing = -1
    input.value = ''
    render()
  }
}
