import { countWords } from "./words";

export interface FrontmatterField {
	key: string;
	value: string;
	words: number;
	chars: number;
}

const NAMED_ESCAPES: Record<string, string> = {
	"b": "\b",
	"t": "\t",
	"n": "\n",
	"f": "\f",
	"r": "\r",
	"e": "\x1B",
	"0": "\0",
	"\"": "\"",
	"/": "/",
	"\\": "\\",
};

function createFrontmatterField(key: string, rawValue: string): FrontmatterField {
	const value = rawValue.trim();

	return { key, value, words: countWords(value), chars: value.length };
}

/** Decodes the escapes of a double-quoted string, which YAML and TOML share. */
function decodeEscapes(text: string): string {
	return text.replace(
		/\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|(\r?\n\s*)|(.))/g,
		(match, hex2?: string, hex4?: string, hex8?: string, lineBreak?: string, char?: string) => {
			if (lineBreak) {
				return "";
			}

			if (char) {
				return NAMED_ESCAPES[char] ?? match;
			}

			const code = Number.parseInt(hex2 ?? hex4 ?? hex8 ?? "", 16);

			return code <= 0x10FFFF ? String.fromCodePoint(code) : match;
		},
	);
}

/** Returns the quoted string that starts at an index, including its quotes. */
function matchQuoted(text: string, index: number): string | undefined {
	const quotedRe = text[index] === "\"" ? /"(?:[^"\\]|\\[\s\S])*"/y : /'(?:[^']|'')*'/y;

	quotedRe.lastIndex = index;

	return quotedRe.exec(text)?.[0];
}

function unquoteYaml(quoted: string): string {
	const text = quoted.slice(1, -1);
	const value = quoted[0] === "\"" ? decodeEscapes(text) : text.replace(/''/g, "'");

	return value.replace(/[ \t]*\r?\n\s*/g, " ");
}

interface ScannedValue {
	text: string;
	end: number;
	isClosed: boolean;
}

/**
 * Reads up to the end of the line or, when bracketed, up to the closing
 * bracket. Comments are left out. Quotes only start a string where a value can
 * start, so that an apostrophe is not mistaken for one.
 */
function scanValue(text: string, start: number, isBracketed: boolean, isToml: boolean): ScannedValue {
	let value = "";
	let depth = 0;
	let previous = "";
	let isAfterSpace = false;
	let i = start;

	while (i < text.length) {
		const char = text[i];

		if (char === "\n") {
			if (!isBracketed) {
				break;
			}

			value += isAfterSpace ? "" : " ";
			isAfterSpace = true;
			i++;

			while (/\s/.test(text[i] ?? "")) i++;

			continue;
		}

		if (char === "#" && (isToml || i === 0 || /\s/.test(text[i - 1]))) {
			const lineEnd = text.indexOf("\n", i);

			i = lineEnd === -1 ? text.length : lineEnd;
			continue;
		}

		if ((char === "\"" || char === "'") && (previous === "" || "[{,:=-".includes(previous))) {
			const quoted = matchQuoted(text, i);

			if (quoted) {
				value += quoted;
				previous = char;
				isAfterSpace = false;
				i += quoted.length;
				continue;
			}
		}

		value += char;
		i++;

		isAfterSpace = char === " " || char === "\t";

		if (!isAfterSpace) {
			previous = char;
		}

		if (isBracketed && (char === "[" || char === "{")) {
			depth++;
		} else if (isBracketed && (char === "]" || char === "}") && --depth === 0) {
			return { text: value, end: i, isClosed: true };
		}
	}

	return { text: value.trimEnd(), end: i, isClosed: !isBracketed };
}

/** Reads a YAML value that is a single quoted string or bracketed collection. */
function readDelimitedYaml(text: string): string | undefined {
	let value: string | undefined;
	let end = 0;

	if (text[0] === "\"" || text[0] === "'") {
		const quoted = matchQuoted(text, 0);

		end = quoted?.length ?? 0;
		value = quoted && unquoteYaml(quoted);
	} else if (text[0] === "[" || text[0] === "{") {
		const scanned = scanValue(text, 0, true, false);

		end = scanned.end;
		value = scanned.isClosed ? scanned.text : undefined;
	}

	// With more text behind it, the value only happens to start with a quote
	return /^[ \t]*(?:[ \t]#.*)?(?:\r?\n|$)/.test(text.slice(end)) ? value : undefined;
}

function indentOf(line: string): number {
	return line.length - line.trimStart().length;
}

/** Reads a YAML value that can continue on the indented lines after it. */
function readPlainYaml(lines: string[]): string {
	const parts: string[] = [];

	// Lines indented further than this belong to a block scalar, where "#"
	// does not start a comment.
	let scalarIndent = Infinity;

	lines.forEach((line, index) => {
		if (index > 0 && !/^(?:\s|-\s)/.test(line)) {
			return;
		}

		if (index > 0 && (line.trim() === "" || indentOf(line) > scalarIndent)) {
			parts.push(line.trim());
			return;
		}

		const item = scanValue(line, 0, false, false).text.trim().replace(index > 0 ? /^(?:-(?:\s+|$))+/ : "", "");
		const indicator = item.match(/(?:^|:\s)([|>][-+0-9]{0,2})$/)?.[1];

		scalarIndent = indicator === undefined ? Infinity : index > 0 ? indentOf(line) : -1;
		parts.push(indicator === undefined ? readDelimitedYaml(item) ?? item : item.slice(0, -indicator.length).trim());
	});

	return parts.filter((part) => part !== "").join(" ");
}

/** Splits an unindented "key: value" line. */
function splitYamlKey(line: string): [key: string, value: string] | undefined {
	if (line[0] === "\"" || line[0] === "'") {
		const quoted = matchQuoted(line, 0);
		const value = quoted && line.slice(quoted.length).match(/^\s*:(?:\s+(.*))?$/);

		return value ? [unquoteYaml(quoted), value[1] ?? ""] : undefined;
	}

	const simple = line.match(/^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/);

	if (simple) {
		return [simple[1], simple[2]];
	}

	const end = line.search(/:(?:\s|$)/);
	const key = line.slice(0, Math.max(end, 0)).trimEnd();

	return /^[^\s\-?:,[\]{}#&*!|>%@`<]/.test(key) && !/\s#/.test(key) ? [key, line.slice(end + 1).trim()] : undefined;
}

/** Reads the top-level fields of YAML frontmatter. */
export function parseYamlFields(yamlBlock: string): FrontmatterField[] {
	const entries: { key: string; lines: string[] }[] = [];

	for (const line of yamlBlock.split(/\r?\n/)) {
		const field = splitYamlKey(line);

		if (field) {
			entries.push({ key: field[0], lines: [field[1]] });
		} else {
			entries[entries.length - 1]?.lines.push(line);
		}
	}

	return entries.map(({ key, lines }) => {
		// A heading can mark where to count. YAML reads an unquoted one as a
		// comment, which is never what was meant here.
		if (/^(?:begin|end)-word-count$/.test(key) && lines[0].startsWith("#")) {
			return createFrontmatterField(key, lines[0]);
		}

		return createFrontmatterField(key, readDelimitedYaml(lines.join("\n")) ?? readPlainYaml(lines));
	});
}

/** Finds the closing quotes of a multi-line TOML string. */
function findTomlStringEnd(text: string, start: number, quotes: string): number {
	let end = text.indexOf(quotes, start);

	while (quotes === "\"\"\"" && end !== -1) {
		let backslashes = 0;

		while (end - backslashes > start && text[end - backslashes - 1] === "\\") backslashes++;

		if (backslashes % 2 === 0) {
			break;
		}

		end = text.indexOf(quotes, end + 1);
	}

	if (end === -1) {
		return text.length;
	}

	// Up to two more quotes can come before the closing ones
	while (text[end + 3] === quotes[0] && !text.startsWith(quotes, end + 3)) end++;

	return end;
}

function readTomlValue(text: string, start: number): { value: string; end: number } {
	const quotes = text.slice(start, start + 3);

	if (quotes === "\"\"\"" || quotes === "'''") {
		const end = findTomlStringEnd(text, start + 3, quotes);
		const value = text.slice(start + 3, end);

		return { value: quotes === "\"\"\"" ? decodeEscapes(value) : value, end: end + 3 };
	}

	const stringRe = /"((?:[^"\\\n]|\\.)*)"|'([^'\n]*)'/y;

	stringRe.lastIndex = start;

	const string = stringRe.exec(text);

	if (string) {
		return { value: string[2] ?? decodeEscapes(string[1]), end: stringRe.lastIndex };
	}

	const scanned = scanValue(text, start, text[start] === "[" || text[start] === "{", true);

	return { value: scanned.text, end: scanned.end };
}

/** Reads the fields of TOML frontmatter. Those in a table get its name in front, such as params.color. */
export function parseTomlFields(tomlBlock: string): FrontmatterField[] {
	const fields: FrontmatterField[] = [];
	const text = tomlBlock.replace(/\r\n/g, "\n");
	let table = "";
	let position = 0;

	while (position < text.length) {
		const lineEnd = text.indexOf("\n", position);
		const line = text.slice(position, lineEnd === -1 ? text.length : lineEnd);
		const header = line.match(/^\s*\[+([^[\]]+)\]+\s*(?:#.*)?$/);
		const field = line.match(/^\s*((?:"(?:[^"\\]|\\.)*"|'[^']*'|[\w-]+)(?:\s*\.\s*(?:"(?:[^"\\]|\\.)*"|'[^']*'|[\w-]+))*)\s*=\s*/);
		let end = position + line.length;

		if (header) {
			table = `${header[1].trim()}.`;
		} else if (field) {
			const keyParts = field[1].match(/"(?:[^"\\]|\\.)*"|'[^']*'|[\w-]+/g) ?? [];
			const key = keyParts.map((part) => part.replace(/^(["'])(.*)\1$/, "$2")).join(".");
			const value = readTomlValue(text, position + field[0].length);

			fields.push(createFrontmatterField(table + key, value.value));
			end = value.end;
		}

		const nextLine = text.indexOf("\n", end);

		position = nextLine === -1 ? text.length : nextLine + 1;
	}

	return fields;
}
