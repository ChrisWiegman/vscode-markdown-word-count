export interface FrontmatterField {
	key: string;
	value: string;
	words: number;
	chars: number;
}

export interface ParsedMarkdown {
	frontmatterFields: FrontmatterField[];
	contentText: string;
	contentWords: number;
	contentChars: number;
	hasFrontmatter: boolean;
}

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

function getFrontmatterFieldValue(fields: FrontmatterField[], key: string): string {
	return fields.find((field) => field.key === key)?.value ?? "";
}

function getCountableContentText(contentText: string, frontmatterFields: FrontmatterField[]): string {
	const beginMarker = getFrontmatterFieldValue(frontmatterFields, "begin-word-count");
	const endMarker = getFrontmatterFieldValue(frontmatterFields, "end-word-count");

	let countableText = contentText;

	if (beginMarker) {
		const beginIndex = countableText.indexOf(beginMarker);

		if (beginIndex >= 0) {
			countableText = countableText.slice(beginIndex + beginMarker.length);
		}
	}

	if (endMarker) {
		const endIndex = countableText.indexOf(endMarker);

		if (endIndex >= 0) {
			countableText = countableText.slice(0, endIndex);
		}
	}

	return countableText;
}

// Matches the start of a fenced code block, including fences nested in
// blockquotes and list items. A backtick fence cannot have backticks in its
// info string (that would be inline code).
const FENCE_OPEN_RE = /^[ \t]*(?:(?:>|[-*+][ \t]|\d{1,9}[.)][ \t])[ \t]*)*(`{3,}(?!.*`)|~{3,})/;
const FENCE_CLOSE_RE = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/;

function stripFencedCodeBlocks(text: string): string {
	const kept: string[] = [];

	// Lines of the fence being read. They are restored if it is never closed,
	// so the count does not collapse while a code block is still being typed.
	let pending: string[] = [];
	let fence = "";

	for (const line of text.split("\n")) {
		if (!fence) {
			fence = line.match(FENCE_OPEN_RE)?.[1] ?? "";
			(fence ? pending : kept).push(line);
			continue;
		}

		pending.push(line);

		const closing = line.match(FENCE_CLOSE_RE)?.[1];

		if (closing && closing[0] === fence[0] && closing.length >= fence.length) {
			pending = [];
			fence = "";
		}
	}

	return kept.concat(pending).join("\n");
}

const TABLE_DELIMITER_RE = /^[ \t>]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

function stripTableSyntax(text: string): string {
	const lines = text.split("\n");
	const stripPipes = (line: string) => line.replace(/(?<!\\)\|/g, " ");

	for (let i = 1; i < lines.length; i++) {
		if (!lines[i].includes("|") || !lines[i - 1].includes("|") || !TABLE_DELIMITER_RE.test(lines[i])) {
			continue;
		}

		lines[i - 1] = stripPipes(lines[i - 1]);
		lines[i] = "";

		while (i + 1 < lines.length && lines[i + 1].includes("|")) {
			i++;
			lines[i] = stripPipes(lines[i]);
		}
	}

	return lines.join("\n");
}

// Strips Markdown syntax so that only the prose is left to count. The order
// matters: code goes first so that its contents are not read as other syntax.
function stripMarkdown(text: string): string {
	const withoutCode = stripFencedCodeBlocks(text.replace(/\r\n/g, "\n"))
		// inline code, which cannot span a blank line
		.replace(/(?<![\\`])(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g, "")
		.replace(/\{\{([<%])[\s\S]*?[%>]\}\}/g, "")                  // Hugo shortcodes, keeping text between a pair
		.replace(/<!--[\s\S]*?-->/g, "")                         // HTML comments
		.replace(/<[A-Za-z/!?][^<>]*>/g, "");                    // HTML tags and autolinks

	return stripTableSyntax(withoutCode)
		// images, then links (keeping the link text)
		.replace(/!\[(?:[^[\]]|\[[^[\]]*\])*\](?:\((?:[^()]|\([^()]*\))*\)|\[[^[\]]*\])/g, "")
		.replace(/\[([^[\]]*)\](?:\((?:[^()]|\([^()]*\))*\)|\[[^[\]]*\])/g, "$1")
		// footnote markers (keeping the note text) and link reference definitions
		.replace(/\[\^[^[\]\s]+\]:?/g, "")
		.replace(/^ {0,3}\[[^[\]\n]+\]:[ \t]*\S+(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?[ \t]*$/gm, "")
		// thematic breaks and setext heading underlines
		.replace(/^[ \t>]*([-*_=])(?:[ \t]*\1)*[ \t]*$/gm, "")
		// task list checkboxes, then blockquote and list markers at any nesting
		.replace(/^([ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[[ xX]\](?=\s|$)/gm, "$1")
		.replace(/^[ \t]*(?:(?:>|(?:[-*+]|\d{1,9}[.)])(?=\s|$))[ \t]*)+/gm, "")
		// headings, with optional closing markers
		.replace(/^[ \t]*#{1,6}(?:[ \t]+(.*?))??(?:[ \t]+#+)?[ \t]*$/gm, "$1")
		// bold, italic and strikethrough
		.replace(/(?<!\\)(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2")
		.replace(/(?<!\\)\*(?=\S)(.+?)(?<=[^\s\\])\*/g, "$1")
		.replace(/(?<![\p{L}\p{N}\\])_(?=\S)(.+?)(?<=[^\s\\])_(?![\p{L}\p{N}])/gu, "$1")
		.replace(/~~(.*?)~~/g, "$1")
		.replace(/\\([!-/:-@[-`{-~])/g, "$1");                   // backslash escapes
}

function createFrontmatterField(key: string, rawValue: string): FrontmatterField {
	const value = rawValue.trim().replace(/^(["'])([\s\S]*)\1$/, "$2");

	return { key, value, words: countWords(value), chars: value.length };
}

function parseFrontmatterFields(yamlBlock: string): FrontmatterField[] {
	const fields: FrontmatterField[] = [];

	let currentKey: string | null = null;
	let currentValue = "";
	let isBlockScalar = false;

	for (const line of yamlBlock.split(/\r?\n/)) {
		const keyValueMatch = line.match(/^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/);

		if (keyValueMatch) {
			if (currentKey !== null) {
				fields.push(createFrontmatterField(currentKey, currentValue));
			}

			currentKey = keyValueMatch[1];
			// "|" and ">" (with optional modifiers) introduce a multi-line
			// value and are not part of it.
			isBlockScalar = /^[|>][-+0-9]{0,2}\s*(?:#.*)?$/.test(keyValueMatch[2]);
			currentValue = isBlockScalar ? "" : keyValueMatch[2];
		} else if (currentKey !== null && /^(?:\s|-\s)/.test(line)) {
			const text = line.trim();

			currentValue += " " + (isBlockScalar ? text : text.replace(/^-\s+/, ""));
		}
	}

	if (currentKey !== null) {
		fields.push(createFrontmatterField(currentKey, currentValue));
	}

	return fields;
}

/** Reads the fields of TOML frontmatter. Those in a table get its name in front, such as params.color. */
function parseTomlFields(tomlBlock: string): FrontmatterField[] {
	const fields: FrontmatterField[] = [];
	const lines = tomlBlock.split(/\r?\n/);
	let table = "";

	for (let i = 0; i < lines.length; i++) {
		const header = lines[i].match(/^\s*\[+\s*([^\]]+?)\s*\]+\s*(?:#.*)?$/);

		if (header) {
			table = `${header[1]}.`;
			continue;
		}

		const match = lines[i].match(/^\s*(?:"([^"]+)"|'([^']+)'|([\w.-]+))\s*=\s*(.*)$/);

		if (!match) continue;

		let value = match[4];
		const quotes = value.match(/^("""|''')/)?.[1];

		if (quotes) {
			while (!value.slice(3).includes(quotes) && i + 1 < lines.length) value += `\n${lines[++i]}`;

			const end = value.indexOf(quotes, 3);

			value = value.slice(3, end === -1 ? undefined : end);
		} else if (value.startsWith("[")) {
			while (!/\][ \t]*(?:#.*)?$/.test(value) && i + 1 < lines.length) value += ` ${lines[++i].trim()}`;
		} else {
			// A comment can follow the value, but "#" also occurs inside quotes
			value = value.match(/^(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^#]*)/)?.[0] ?? value;
		}

		fields.push(createFrontmatterField(table + (match[1] ?? match[2] ?? match[3]), value));
	}

	return fields;
}

export function parseMarkdown(text: string, enableFrontmatter = true): ParsedMarkdown {
	const frontmatterMatch = enableFrontmatter
		? text.match(/^(---|\+\+\+)[ \t]*\r?\n(?:([\s\S]*?)\r?\n)??\1[ \t]*(?:\r?\n([\s\S]*))?$/)
		: null;
	const parseFields = frontmatterMatch?.[1] === "+++" ? parseTomlFields : parseFrontmatterFields;
	const frontmatterFields = parseFields(frontmatterMatch?.[2] ?? "");
	const contentText = frontmatterMatch ? frontmatterMatch[3] ?? "" : text;
	const stripped = stripMarkdown(getCountableContentText(contentText, frontmatterFields));

	return {
		frontmatterFields,
		contentText,
		contentWords: countWords(stripped),
		contentChars: stripped.trim().length,
		hasFrontmatter: frontmatterMatch !== null,
	};
}
