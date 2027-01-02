// Chinese and Japanese are written without spaces. By convention (and as in
// Microsoft Word) each character counts as a word. The two literals are the
// Japanese long vowel marks, which Unicode does not assign to a single script.
const CJK_CHARACTER_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30FC\uFF70]/gu;

// These scripts have multi-character words but no spaces between them, so
// finding the words takes a dictionary, which Intl.Segmenter provides.
const UNSPACED_SCRIPT_RE = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]+/gu;

let wordSegmenter: Intl.Segmenter | undefined;

function countSegmentedWords(text: string): number {
	wordSegmenter ??= new Intl.Segmenter(undefined, { granularity: "word" });

	let count = 0;

	for (const segment of wordSegmenter.segment(text)) {
		if (segment.isWordLike) {
			count++;
		}
	}

	return count;
}

export function countWords(text: string): number {
	let count = 0;

	const spacedText = text
		.replace(CJK_CHARACTER_RE, () => {
			count++;

			return " ";
		})
		.replace(UNSPACED_SCRIPT_RE, (run) => {
			count += countSegmentedWords(run);

			return " ";
		});

	// Everything else is separated by spaces. Standalone punctuation and
	// symbols, such as a spaced dash or "&", are not words.
	for (const token of spacedText.split(/\s+/)) {
		if (/[\p{L}\p{N}]/u.test(token)) {
			count++;
		}
	}

	return count;
}
