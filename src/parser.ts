import { FrontmatterField, parseTomlFields, parseYamlFields } from "./frontmatter";
import { stripMarkdown } from "./markdown";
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

/**
 * Counts a Markdown document. Without frontmatter support the text is taken to
 * be an excerpt, such as a selection, that can start in the middle of a list.
 */
export function parseMarkdown(text: string, enableFrontmatter = true): ParsedMarkdown {
	// Files read by other extensions can still have their byte order mark
	const source = text.replace(/^\uFEFF/, "");
	const frontmatterMatch = enableFrontmatter
		? source.match(/^(---|\+\+\+)[ \t]*\r?\n(?:([\s\S]*?)\r?\n)??\1[ \t]*(?:\r?\n([\s\S]*))?$/)
		: null;
	const parseFields = frontmatterMatch?.[1] === "+++" ? parseTomlFields : parseYamlFields;
	const frontmatterFields = parseFields(frontmatterMatch?.[2] ?? "");
	const contentText = frontmatterMatch ? frontmatterMatch[3] ?? "" : source;
	const stripped = stripMarkdown(getCountableContentText(contentText, frontmatterFields), !enableFrontmatter);

	return {
		frontmatterFields,
		contentText,
		contentWords: countWords(stripped),
		contentChars: stripped.trim().length,
		hasFrontmatter: frontmatterMatch !== null,
	};
}
