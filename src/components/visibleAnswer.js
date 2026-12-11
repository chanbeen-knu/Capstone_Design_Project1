export function visibleAnswer(message) {
  if (message.explanation) return message.explanation;
  if (message.agent === 'vector') return message.content.replace(/(?:[ \t]+\[\d+\])+(?=\s*$)/gm, '');
  if (message.intent === 'checklist') return message.content.replace(
    /\s*(?:꼭 지킬|가장 많이 제시된 대책)\s*\d+가지(?:예요|에요|입니다)[.!?]?/g, '');
  return message.content;
}
