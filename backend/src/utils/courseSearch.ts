const persianLetterVariants: Record<string, string> = {
  'ک': '[کك]',
  'ك': '[کك]',
  'ی': '[یيى]',
  'ي': '[یيى]',
  'ى': '[یيى]',
};

const arabicLetter = /[\u0621-\u064a\u066e-\u06d3]/u;
const optionalSpacingAndMarks = '[\\s\u0640\u064b-\u065f\u0670\u200c\u200d]*';

export function courseSearchPatterns(query: string): RegExp[] {
  const words = new Set(
    query.normalize('NFKC').toLowerCase()
      .replace(/[\u0640\u064b-\u065f\u0670]/gu, '')
      .split(/[\s\u0000\u200c\u200d]+/u)
      .filter(Boolean),
  );

  return Array.from(words, (word) => {
    const characters = Array.from(word);
    const pattern = characters.map((character, index) => {
      const previous = characters[index - 1];
      const separator = previous && arabicLetter.test(previous) && arabicLetter.test(character)
        ? optionalSpacingAndMarks
        : '';
      const literal = character.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&');
      return separator + (persianLetterVariants[character] ?? literal);
    }).join('');
    return new RegExp(pattern, 'i');
  });
}
