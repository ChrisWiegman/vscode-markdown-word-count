import { FrontmatterField, parseTomlFields, parseYamlFields } from "./frontmatter";
import { countWords } from "./words";

export { countWords, FrontmatterField };

export interface ParsedMarkdown {
	frontmatterFields: FrontmatterField[];
	contentText: string;
	contentWords: number;
	contentChars: number;
	hasFrontmatter: boolean;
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

export function parseMarkdown(text: string, enableFrontmatter = true): ParsedMarkdown {
	const frontmatterMatch = enableFrontmatter
		? text.match(/^(---|\+\+\+)[ \t]*\r?\n(?:([\s\S]*?)\r?\n)??\1[ \t]*(?:\r?\n([\s\S]*))?$/)
		: null;
	const parseFields = frontmatterMatch?.[1] === "+++" ? parseTomlFields : parseYamlFields;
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
