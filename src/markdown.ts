// Stands in for punctuation that must not be read as Markdown syntax, such as
// after a backslash. It is a private use character, so it is never a word.
const LITERAL = "\uE000";

const FENCE_RE = /^(`{3,}(?!.*`)|~{3,})/;
const LIST_MARKER_RE = /^(?:[-*+]|(\d{1,9})[.)])(?=[ \t]|$)/;
const THEMATIC_BREAK_RE = /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const SETEXT_UNDERLINE_RE = /^(?:-+|=+)[ \t]*$/;
const HEADING_RE = /^#{1,6}(?=[ \t]|$)/;

const SHORTCODE = String.raw`\{\{[<%](?:(?![>%]\}\})[\s\S])*[>%]\}\}`;
const QUOTED_ATTRIBUTE = String.raw`"(?:[^"{]|\{(?!\{[<%])|${SHORTCODE})*"|'(?:[^'{]|\{(?!\{[<%])|${SHORTCODE})*'`;
const OPEN_TAG_RE = new RegExp(String.raw`<([A-Za-z][A-Za-z0-9-]*)(?:\s+[A-Za-z_:@][\w.:@-]*(?:\s*=\s*(?:${QUOTED_ATTRIBUTE}|[^\s"'=<>${"`"}]+))?)*\s*\/?>`, "y");
const CLOSING_TAG_RE = /<\/([A-Za-z][A-Za-z0-9-]*)\s*>/y;
const AUTOLINK_RE = /<(?:[A-Za-z][A-Za-z0-9+.-]+:[^\s<>]*|[\w.+-]+@[\w.-]+)>/y;
const DECLARATION_RE = /<![A-Za-z][^<>]*>/y;

// Tags that a browser starts a new line or cell for, so the text before and
// after them is not one word.
const BREAKING_TAG_RE = /^(?:address|article|aside|blockquote|br|caption|center|dd|details|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|legend|li|main|nav|ol|option|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)$/i;

const ENTITY_RE = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,31}));/y;
const SPACE_ENTITY_RE = /^(?:nbsp|ensp|emsp|thinsp)$/;
const INVISIBLE_ENTITY_RE = /^(?:shy|zwj|zwnj|lrm|rlm)$/;
const PUNCTUATION_ENTITY_RE = /^(?:amp|lt|gt|quot|apos|[nm]dash|hellip|[lr][sd]quo|[sb]dquo|sbquo|[lr]s?aquo|bull|middot|copy|reg|trade|times|divide|plusmn|minus|deg|sect|para|[dD]agger|[lrudh]arr|euro|pound|yen|cent|curren|iexcl|iquest|star|check|ne|le|ge)$/;
const ACCENTED_ENTITY_RE = /^([A-Za-z])(?:acute|grave|circ|uml|tilde|cedil|ring|caron|slash)$/;

const FOOTNOTE_MARKER_RE = /\[\^[^[\]\s]+\]:?/y;
const NESTED_MARKERS_RE = /^(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)|>[ \t]*)+/;
const CHECKBOX_RE = /^\[[ xX]\](?=\s|$)/;
const CALLOUT_RE = /^\[![\w-]+\][+-]?/;
const LINK_LABEL_RE = /\[(?:[^[\]\\]|\\[\s\S])*\]/y;
const LINK_TITLE_RE = /[ \t\n]+(?:"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\((?:[^()\\]|\\[\s\S])*\))/y;
const LENIENT_LINK_TARGET_RE = /\((?:[^()]|\([^()]*\))*\)/y;
const DEFINITION_RE = /\[(?!\^)((?:[^[\]\\\n]|\\.)+)\]:[ \t]*(?:\n[ \t>]*)?(?:<[^<>\n]*>|[^\s<]\S*)(?:(?:[ \t]+|[ \t]*\n[ \t>]*)(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\((?:[^()\\\n]|\\.)*\)))?[ \t]*(?=\n|$)/y;
const PLAIN_TEXT_RE = /[^\\`<{![\]&\n]+/y;

const MAX_LABEL_LENGTH = 999;
const MAX_NESTED_PARENTHESES = 32;

function matchAt(re: RegExp, text: string, index: number): RegExpExecArray | null {
	re.lastIndex = index;

	return re.exec(text);
}

function normalizeLabel(label: string): string {
	return label.trim().replace(/\s+/g, " ").toLowerCase();
}

/** The column that text starts at, with tab stops every four columns. */
function measureIndent(line: string): number {
	let width = 0;

	for (const char of line) {
		if (char === " ") {
			width++;
		} else if (char === "\t") {
			width += 4 - width % 4;
		} else {
			break;
		}
	}

	return width;
}

interface Line {
	end: number;
	indent: number;
	quoteDepth: number;
	// Without quote markers and indentation
	text: string;
}

interface Bracket {
	// Where the bracket is in the kept text, and where its contents start
	index: number;
	start: number;
	isImage: boolean;
}

/**
 * Reads Markdown from start to end and leaves out everything that hides its
 * contents: code, comments, HTML tags, shortcodes and link targets. Whichever
 * starts first wins, so that a backtick in a comment does not start code and
 * the other way around.
 */
class MarkdownScanner {
	private readonly kept: string[] = [];
	private readonly definitions = new Set<string>();
	private brackets: Bracket[] = [];
	private position = 0;

	// The end of the paragraph, list item or heading being read. Inline
	// syntax cannot continue past it.
	private blockEnd = 0;

	// What the lines so far mean for the next one
	private listIndent = 0;
	private isInQuotedList = false;
	private isInParagraph = false;
	private quoteDepth = 0;
	private isAfterBlankLine = true;

	// What is known not to follow, so that it is not searched for again
	private readonly missing = new Set<string>();
	private readonly missingInBlock = new Set<number>();
	private readonly unclosedFences = new Map<string, number>();

	constructor(private readonly text: string, isExcerpt: boolean) {
		for (const match of text.matchAll(/^[ \t>]*\[((?:[^[\]\\\n]|\\.)+)\]:/gm)) {
			this.definitions.add(normalizeLabel(match[1]));
		}

		// An excerpt can start inside a list, where indented text is not code
		if (isExcerpt) {
			this.listIndent = measureIndent(text.replace(/^(?:[ \t]*\n)+/, ""));
		}
	}

	scan(): string {
		let isLineStart = true;

		while (this.position < this.text.length) {
			if (isLineStart) {
				isLineStart = this.startLine();
				continue;
			}

			isLineStart = this.text[this.position] === "\n";
			this.scanInline();
		}

		return this.kept.join("");
	}

	private readLine(start: number): Line {
		const newline = this.text.indexOf("\n", start);
		const end = newline === -1 ? this.text.length : newline;
		const source = this.text.slice(start, end);
		const quote = source.match(/^(?:[ \t]*>)+/)?.[0] ?? "";
		const rest = source.slice(quote.length);

		return {
			end,
			indent: measureIndent(rest),
			quoteDepth: quote.replace(/[ \t]/g, "").length,
			text: rest.trimStart(),
		};
	}

	/** Whether a list marker starts a list item instead of being part of the text. */
	private isListItem(line: Line): boolean {
		const marker = line.text.match(LIST_MARKER_RE);

		if (!marker || THEMATIC_BREAK_RE.test(line.text)) {
			return false;
		}

		// A sentence can wrap just before a number. Only 1 interrupts a paragraph.
		const isInList = line.quoteDepth > 0 ? this.isInQuotedList : this.listIndent > 0;

		return !this.isInParagraph || isInList || marker[1] === undefined || Number(marker[1]) === 1;
	}

	private findBlockEnd(): number {
		const lineStart = this.text.lastIndexOf("\n", this.position - 1) + 1;
		let line = this.readLine(lineStart);

		if (HEADING_RE.test(line.text.replace(/^(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)+/, ""))) {
			return line.end;
		}

		while (line.end < this.text.length) {
			const next = this.readLine(line.end + 1);

			if (
				next.text === "" ||
				next.quoteDepth > line.quoteDepth ||
				HEADING_RE.test(next.text) ||
				FENCE_RE.test(next.text) ||
				THEMATIC_BREAK_RE.test(next.text) ||
				SETEXT_UNDERLINE_RE.test(next.text) ||
				this.isListItem(next)
			) {
				break;
			}

			line = next;
		}

		return line.end;
	}

	/** Reads what only occurs at the start of a line. Returns whether it took whole lines. */
	private startLine(): boolean {
		const { text } = this;
		const start = this.position;
		const line = this.readLine(start);

		// A quote interrupts a paragraph, but a paragraph can outlast a quote
		this.isInParagraph &&= line.quoteDepth <= this.quoteDepth;
		this.quoteDepth = line.quoteDepth;

		if (line.text === "") {
			this.brackets = [];
			this.isAfterBlankLine = true;
			this.isInParagraph = false;
			this.isInQuotedList &&= line.quoteDepth > 0;
			this.keepLines(line.end);

			return true;
		}

		const isIndentedCode = line.quoteDepth === 0 && line.indent >= 4 && this.isAfterBlankLine && this.listIndent === 0;

		if (isIndentedCode) {
			// Blank lines do not end the code, so the next line is read the same way
			this.position = Math.min(line.end + 1, text.length);

			return true;
		}

		const isListItem = this.isListItem(line);
		const markers = isListItem ? line.text.match(NESTED_MARKERS_RE)?.[0] ?? "" : "";
		const content = line.text.slice(markers.length);
		const fence = content.match(FENCE_RE)?.[1];

		// Quote and list markers are not text
		if (line.quoteDepth > 0 || isListItem) {
			this.position = line.end - content.length;
		}

		if (line.quoteDepth > 0) {
			this.isInQuotedList ||= isListItem;
		} else {
			this.isInQuotedList = false;
			this.trackList(line, isListItem);
		}

		if (fence) {
			const fenceIndent = line.indent + markers.length;
			const end = this.findFenceEnd(line, fence, fenceIndent, isListItem);

			this.isAfterBlankLine = false;
			this.isInParagraph = false;
			this.brackets = [];

			if (end !== undefined) {
				this.position = end;

				return true;
			}

			// Without an end, count the text so that the count does not
			// collapse while a code block is still being typed.
			this.keepLines(line.end);

			return true;
		}

		if (start >= this.blockEnd) {
			this.blockEnd = 0;
			this.missingInBlock.clear();
			this.brackets = [];
		}

		const definition = matchAt(DEFINITION_RE, text, line.end - content.length);
		const hiddenStart = (isListItem ? CHECKBOX_RE : line.quoteDepth > 0 ? CALLOUT_RE : undefined)?.exec(content)?.[0] ?? "";

		if (definition) {
			this.position = DEFINITION_RE.lastIndex;
		} else if (hiddenStart) {
			this.position += hiddenStart.length;
		}

		this.isAfterBlankLine = false;
		this.isInParagraph = !isListItem && !THEMATIC_BREAK_RE.test(line.text) && !HEADING_RE.test(line.text) && !SETEXT_UNDERLINE_RE.test(line.text);

		return false;
	}

	private trackList(line: Line, isListItem: boolean): void {
		if (isListItem) {
			const marker = line.text.match(/^\S+[ \t]{0,4}/)?.[0] ?? "";

			if (this.listIndent === 0 || line.indent < this.listIndent) {
				this.listIndent = line.indent + marker.length;
			}
		} else if (/^(?:\[\^[^\]\s]+\]:|:[ \t])/.test(line.text)) {
			// Footnotes and definitions also continue on indented lines
			this.listIndent = 2;
		} else if (line.indent < this.listIndent && this.isAfterBlankLine) {
			this.listIndent = 0;
		}
	}

	/** Returns where the text continues after a fenced code block, if it is closed. */
	private findFenceEnd(opening: Line, fence: string, fenceIndent: number, isListItem: boolean): number | undefined {
		const isInList = isListItem || (opening.quoteDepth === 0 && this.listIndent > 0 && opening.indent >= this.listIndent);
		const containerIndent = isListItem ? opening.indent + 2 : isInList ? this.listIndent : 0;
		const kind = `${fence[0]}${opening.quoteDepth}${isInList}`;

		if (fence.length >= (this.unclosedFences.get(kind) ?? Infinity)) {
			return undefined;
		}

		let { end } = opening;

		while (end < this.text.length) {
			const start = end + 1;
			const line = this.readLine(start);
			const isOutside = line.quoteDepth < opening.quoteDepth || (line.text !== "" && line.indent < containerIndent);

			if (isOutside) {
				return start;
			}

			const closing = line.text.match(/^(`{3,}|~{3,})[ \t]*$/)?.[1];

			end = line.end;

			if (
				closing?.[0] === fence[0] && closing.length >= fence.length &&
				line.quoteDepth === opening.quoteDepth && line.indent <= fenceIndent + 3
			) {
				return Math.min(end + 1, this.text.length);
			}
		}

		this.unclosedFences.set(kind, fence.length);

		return undefined;
	}

	/** Keeps the text up to the end of a line as it is, including the line break. */
	private keepLines(lineEnd: number): void {
		const end = Math.min(lineEnd + 1, this.text.length);

		this.kept.push(this.text.slice(this.position, end));
		this.position = end;
	}

	private keep(length: number, replacement = this.text.slice(this.position, this.position + length)): void {
		this.kept.push(replacement);
		this.position += length;
	}

	private scanInline(): void {
		const { text, position } = this;

		switch (text[position]) {
			case "\\":
				if (/[!-/:-@[-`{-~]/.test(text[position + 1] ?? "")) {
					this.keep(2, LITERAL);
				} else {
					this.keep(1);
				}

				break;
			case "`":
				this.scanCodeSpan();
				break;
			case "<":
				this.scanAngleBracket();
				break;
			case "{":
				this.keepUnless(this.findShortcodeEnd(position));
				break;
			case "&":
				this.scanEntity();
				break;
			case "!":
				if (text[position + 1] === "[") {
					this.openBracket(true);
				} else {
					this.keep(1);
				}

				break;
			case "[": {
				const footnote = matchAt(FOOTNOTE_MARKER_RE, text, position);

				if (footnote) {
					this.keep(footnote[0].length, "");
				} else {
					this.openBracket(false);
				}

				break;
			}
			case "]":
				this.closeBracket();
				break;
			default:
				this.keep(matchAt(PLAIN_TEXT_RE, text, position)?.[0].length ?? 1);
		}
	}

	/** Leaves out the text up to an index, or keeps one character without an index. */
	private keepUnless(end: number | undefined): void {
		if (end === undefined) {
			this.keep(1);
		} else {
			this.position = end;
		}
	}

	private getBlockEnd(): number {
		if (this.blockEnd <= this.position) {
			this.blockEnd = this.findBlockEnd();
		}

		return this.blockEnd;
	}

	private scanCodeSpan(): void {
		const { text, position } = this;
		const blockEnd = this.getBlockEnd();
		let end = position;

		while (text[end] === "`") end++;

		const length = end - position;

		if (!this.missingInBlock.has(length)) {
			let start = text.indexOf("`", end);

			while (start !== -1 && start < blockEnd) {
				end = start;

				while (text[end] === "`") end++;

				if (end - start === length) {
					this.position = end;

					return;
				}

				start = text.indexOf("`", end);
			}

			this.missingInBlock.add(length);
		}

		this.keep(length);
	}

	/** Finds where a closing delimiter ends, remembering when there are none left. */
	private findAfter(delimiter: string, start: number): number | undefined {
		if (this.missing.has(delimiter)) {
			return undefined;
		}

		const index = this.text.indexOf(delimiter, start);

		if (index === -1) {
			this.missing.add(delimiter);

			return undefined;
		}

		return index + delimiter.length;
	}

	private scanAngleBracket(): void {
		const { text, position } = this;

		if (text.startsWith("<!--", position)) {
			this.keepUnless(this.findAfter("-->", position + 4));

			return;
		}

		if (text.startsWith("<?", position)) {
			this.keepUnless(this.findAfter("?>", position + 2));

			return;
		}

		const other = matchAt(AUTOLINK_RE, text, position) ?? matchAt(DECLARATION_RE, text, position);

		if (other) {
			this.keep(other[0].length, "");

			return;
		}

		// A tag cannot continue past the block it is in
		const block = text.slice(position, this.getBlockEnd());
		const tag = matchAt(OPEN_TAG_RE, block, 0) ?? matchAt(CLOSING_TAG_RE, block, 0);

		if (!tag) {
			this.keep(1);

			return;
		}

		const end = position + tag[0].length;
		const name = tag[1].toLowerCase();

		if ((name === "script" || name === "style") && tag[0][1] !== "/") {
			this.position = this.findRawTextEnd(name, end) ?? end;

			return;
		}

		this.keep(tag[0].length, BREAKING_TAG_RE.test(name) ? " " : "");
	}

	/** Finds the end of a script or style, whose contents are not text. */
	private findRawTextEnd(name: string, start: number): number | undefined {
		if (this.missing.has(name)) {
			return undefined;
		}

		const closingRe = name === "script" ? /<\/script\s*>/gi : /<\/style\s*>/gi;

		if (matchAt(closingRe, this.text, start)) {
			return closingRe.lastIndex;
		}

		this.missing.add(name);

		return undefined;
	}

	/** Finds the end of a Hugo shortcode. Its parameters can contain the closing delimiter in quotes. */
	private findShortcodeEnd(start: number): number | undefined {
		const { text } = this;
		const type = text[start + 2];

		if (text[start + 1] !== "{" || (type !== "<" && type !== "%")) {
			return undefined;
		}

		const delimiter = type === "<" ? ">}}" : "%}}";
		const firstEnd = this.findAfter(delimiter, start + 3);

		if (firstEnd === undefined) {
			return undefined;
		}

		const partRe = /"(?:[^"\\\n]|\\.)*"|`[^`]*`|[>%]\}\}/g;

		partRe.lastIndex = start + 3;

		for (let part = partRe.exec(text); part; part = partRe.exec(text)) {
			if (part[0] === delimiter) {
				return partRe.lastIndex;
			}
		}

		return firstEnd;
	}

	private scanEntity(): void {
		const match = matchAt(ENTITY_RE, this.text, this.position);

		if (!match) {
			this.keep(1);

			return;
		}

		const [entity, decimal, hex, name] = match;

		if (name === undefined) {
			const code = decimal ? Number.parseInt(decimal, 10) : Number.parseInt(hex, 16);
			const char = code <= 0x10FFFF ? String.fromCodePoint(code) : LITERAL;

			this.keep(entity.length, char.replace(/[!-/:-@[-`{-~]/, LITERAL).replace("\n", " "));
		} else if (SPACE_ENTITY_RE.test(name)) {
			this.keep(entity.length, " ");
		} else if (INVISIBLE_ENTITY_RE.test(name)) {
			this.keep(entity.length, "");
		} else if (PUNCTUATION_ENTITY_RE.test(name)) {
			this.keep(entity.length, LITERAL);
		} else {
			this.keep(entity.length, name.match(ACCENTED_ENTITY_RE)?.[1]);
		}
	}

	private openBracket(isImage: boolean): void {
		const length = isImage ? 2 : 1;

		this.brackets.push({ index: this.kept.length, start: this.position + length, isImage });
		this.keep(length);
	}

	private closeBracket(): void {
		const { text, position } = this;
		const bracket = this.brackets.pop();

		if (!bracket) {
			this.keep(1);

			return;
		}

		let end = this.findLinkTargetEnd(position + 1);

		if (end === undefined && position - bracket.start <= MAX_LABEL_LENGTH) {
			// Without a target, the text itself can refer to a definition
			end = this.definitions.has(normalizeLabel(text.slice(bracket.start, position))) ? position + 1 : undefined;
		}

		if (end === undefined) {
			this.keep(1);

			return;
		}

		if (bracket.isImage) {
			this.kept.length = bracket.index;
		} else {
			this.kept[bracket.index] = "";
		}

		this.position = end;
	}

	/** Finds the end of the "(url "title")" or "[label]" behind the text of a link or image. */
	private findLinkTargetEnd(start: number): number | undefined {
		const { text } = this;

		if (text[start] === "[") {
			return matchAt(LINK_LABEL_RE, text, start) ? LINK_LABEL_RE.lastIndex : undefined;
		}

		if (text[start] !== "(") {
			return undefined;
		}

		let end = this.findDestinationEnd(start + 1);

		if (end !== undefined) {
			end = matchAt(LINK_TITLE_RE, text, end) ? LINK_TITLE_RE.lastIndex : end;

			while (/[ \t\n]/.test(text[end] ?? "")) end++;

			if (text[end] === ")" && end < this.getBlockEnd()) {
				return end + 1;
			}
		}

		// Not valid, but still meant as a link, such as a file name with spaces
		const lenient = matchAt(LENIENT_LINK_TARGET_RE, text.slice(start, this.getBlockEnd()), 0);

		return lenient ? start + lenient[0].length : undefined;
	}

	private findDestinationEnd(start: number): number | undefined {
		const { text } = this;
		let end = start;
		let depth = 0;

		while (/[ \t\n]/.test(text[end] ?? "")) end++;

		if (text[end] === "<") {
			const bracketed = matchAt(/<(?:[^<>\\\n]|\\.)*>/y, text, end);

			return bracketed ? end + bracketed[0].length : undefined;
		}

		while (end < text.length && !/\s/.test(text[end])) {
			const shortcodeEnd = text[end] === "{" ? this.findShortcodeEnd(end) : undefined;

			if (shortcodeEnd !== undefined) {
				end = shortcodeEnd;
				continue;
			}

			if (text[end] === "\\" && /[!-/:-@[-`{-~]/.test(text[end + 1] ?? "")) {
				end++;
			} else if (text[end] === "(" && ++depth > MAX_NESTED_PARENTHESES) {
				return undefined;
			} else if (text[end] === ")" && --depth < 0) {
				break;
			}

			end++;
		}

		return end;
	}
}

const TABLE_DELIMITER_RE = /^[ \t>]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

function stripTableSyntax(text: string): string {
	const lines = text.split("\n");
	const stripPipes = (line: string) => line.replace(/\|/g, " ");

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

/** Strips heading markers, and the attributes that Hugo allows after a heading. */
function stripHeading(line: string): string {
	const marker = line.match(/^[ \t]*#{1,6}(?=[ \t]|$)/)?.[0];

	if (marker === undefined) {
		return line;
	}

	return line.slice(marker.length).trimEnd()
		.replace(/\{[ \t]*[#.][^{}]*\}$/, "").trimEnd()
		.replace(/(?<=[ \t])#+$/, "").trim();
}

/**
 * Strips Markdown syntax so that only the prose is left to count. An excerpt
 * is part of a document, so nothing is known about the text before it.
 */
export function stripMarkdown(text: string, isExcerpt = false): string {
	const scanned = new MarkdownScanner(text.replace(/\r\n?/g, "\n"), isExcerpt).scan();

	return stripTableSyntax(scanned)
		// thematic breaks and setext heading underlines
		.replace(/^[ \t>]*([-*_=])(?:[ \t]*\1)*[ \t]*$/gm, "")
		// headings
		.split("\n").map(stripHeading).join("\n")
		// Bold, italic and strikethrough. The length is limited to keep long
		// lines with unmatched markers fast.
		.replace(/(\*\*|__)(?=\S)(.{1,1000}?)(?<=\S)\1/g, "$2")
		.replace(/\*(?=\S)(.{1,1000}?)(?<=\S)\*/g, "$1")
		.replace(/(?<![\p{L}\p{N}])_(?=\S)(.{1,1000}?)(?<=\S)_(?![\p{L}\p{N}])/gu, "$1")
		.replace(/~~(.{0,1000}?)~~/g, "$1");
}
