// Emoji by shortcode (S-6 req 4): ":" and two letters open the picker. A short list of the ones
// people use in work chat; the picker button shows them all.
export const EMOJI: [string, string][] = [
  ["thumbsup", "👍"], ["thumbsdown", "👎"], ["ok_hand", "👌"], ["clap", "👏"], ["pray", "🙏"], ["wave", "👋"],
  ["raised_hands", "🙌"], ["muscle", "💪"], ["point_up", "☝️"], ["eyes", "👀"], ["brain", "🧠"], ["handshake", "🤝"],
  ["smile", "😄"], ["grin", "😁"], ["joy", "😂"], ["slightly_smiling", "🙂"], ["wink", "😉"], ["thinking", "🤔"],
  ["neutral", "😐"], ["sweat_smile", "😅"], ["confused", "😕"], ["cry", "😢"], ["scream", "😱"], ["sunglasses", "😎"],
  ["heart", "❤️"], ["fire", "🔥"], ["sparkles", "✨"], ["star", "⭐"], ["tada", "🎉"], ["rocket", "🚀"],
  ["check", "✅"], ["x", "❌"], ["warning", "⚠️"], ["question", "❓"], ["exclamation", "❗"], ["hourglass", "⏳"],
  ["bulb", "💡"], ["memo", "📝"], ["pushpin", "📌"], ["link", "🔗"], ["lock", "🔒"], ["key", "🔑"],
  ["bug", "🐛"], ["wrench", "🔧"], ["hammer", "🔨"], ["gear", "⚙️"], ["package", "📦"], ["chart", "📈"],
  ["calendar", "📅"], ["clock", "🕐"], ["bell", "🔔"], ["mag", "🔍"], ["art", "🎨"], ["computer", "💻"],
  ["coffee", "☕"], ["construction", "🚧"], ["rotating_light", "🚨"], ["100", "💯"], ["plus1", "➕"], ["arrow_right", "➡️"],
];

export function emojiMatches(query: string, limit = 8): [string, string][] {
  const q = query.toLowerCase();
  const starts = EMOJI.filter(([n]) => n.startsWith(q));
  const has = EMOJI.filter(([n]) => !n.startsWith(q) && n.includes(q));
  return [...starts, ...has].slice(0, limit);
}
