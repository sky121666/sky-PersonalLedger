import { defaultEmojiOptions, type IconOption } from './iconCatalog'
import { CATEGORY_EMOJIS } from './legacyEmoji'

// Preserve the existing category palette, while adding searchable Chinese groups.
const groups: [string, string[]][] = [
  ['餐饮食物', ['🍽️', '🍚', '🍜', '🍱', '🍔', '🍕', '🍟', '🌮', '🥗', '🥐', '🍞', '🥛', '🍳', '🥘', '🍲', '🍿', '🍎', '🍊', '🍇', '🍓', '🍑', '🥤', '🍵', '☕', '🍺', '🍷', '🧁', '🍰', '🍫', '🍬']],
  ['交通出行', ['🚗', '🚕', '🚌', '🚇', '🚄', '✈️', '🛵', '🚲', '🛴', '🚶', '⛽', '🅿️', '🚁', '🛳️', '🚀']],
  ['购物消费', ['🛒', '🛍️', '🏪', '🏬', '💳', '🎁', '📦', '🧾', '💰', '💵', '💴', '🪙', '💎', '👑', '🎀']],
  ['服饰美容', ['👔', '👗', '👠', '👟', '👜', '🧥', '👒', '🕶️', '💄', '💅', '💇', '🧴', '🪮', '👙', '🩱']],
  ['居住生活', ['🏠', '🏢', '🏡', '🛏️', '🛋️', '🪑', '💡', '💧', '🔥', '🧹', '🧺', '🔑', '🚿', '🛁', '🚽']],
  ['通讯办公', ['📱', '💻', '🖥️', '⌨️', '🖨️', '📞', '📧', '📝', '📎', '📁', '🗂️', '✏️', '📐', '🔍', '📊']],
  ['娱乐休闲', ['🎮', '🎬', '🎤', '🎧', '🎸', '🎹', '🎲', '🎯', '🎳', '🎪', '🎠', '🎡', '🎢', '🎰', '🎨']],
  ['运动健身', ['⚽', '🏀', '🏈', '⚾', '🎾', '🏐', '🏓', '🏸', '🥊', '🏊', '🚴', '🏃', '🧘', '🏋️', '⛳']],
  ['医疗健康', ['💊', '💉', '🏥', '🩺', '🩹', '🦷', '👓', '🩼', '♿', '🧬', '🔬', '🩻', '❤️\u200d🩹', '🫀', '🧠']],
  ['教育学习', ['📚', '📖', '🎓', '🏫', '✍️', '📒', '🖊️', '📏', '🔖', '🎒', '📐', '🧮', '🗃️', '📜', '🔭']],
  ['旅行度假', ['🗺️', '🧳', '🏖️', '🏔️', '🏕️', '🎿', '🏄', '🚢', '🗼', '🗽', '🏰', '⛺', '🌅', '🌄', '📸']],
  ['宠物动物', ['🐱', '🐶', '🐹', '🐰', '🦜', '🐠', '🐢', '🦎', '🐍', '🕷️', '🦔', '🐾', '🦴', '🐕', '🐈']],
  ['社交人物', ['👥', '👨\u200d👩\u200d👧', '👶', '👵', '🤝', '💑', '👪', '🧑\u200d🤝\u200d🧑', '💏', '🫂', '👫', '👬', '👭', '🧑\u200d🍼', '👴']],
  ['节日礼物', ['🎂', '🎄', '🎃', '🎆', '🧧', '🎊', '🎉', '🪅', '🎋', '🎍', '💐', '🌹', '🌸', '🎈', '🕯️']],
  ['金融理财', ['📈', '📉', '💹', '🏦', '🏧', '💸', '🧾', '📑', '🏷️', '💲', '🪪', '📃', '🔐', '🗃️', '📂']],
  ['其他常用', ['⭐', '🌟', '❤️', '💜', '💙', '💚', '💛', '🧡', '🤍', '🖤', '❓', '❗', '✅', '❌', '➕']],
]
export const financeEmojiOptions: IconOption[] = []
for (const [group, values] of [...groups, ['常用', CATEGORY_EMOJIS] as [string, string[]]]) {
  for (const value of values) {
    const known = defaultEmojiOptions.find(option => option.value === value)
    const existing = financeEmojiOptions.find(option => option.value === value)
    if (existing) existing.keywords += ` ${group}`
    else financeEmojiOptions.push({ value, label: known?.label || value, keywords: `${group} ${known?.keywords || value}` })
  }
}
export const financeLibraryIcons = ['mdi:food', 'mdi:car', 'mdi:shopping', 'mdi:home', 'mdi:pill', 'mdi:school', 'mdi:tag', 'mdi:receipt', 'mdi:gift', 'mdi:cash']
