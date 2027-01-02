import * as assert from "assert";
import { countWords, parseMarkdown } from "../src/parser";

describe("countWords", () => {
	it("returns 0 for an empty string", () => {
		assert.strictEqual(countWords(""), 0);
	});

	it("returns 0 for whitespace-only string", () => {
		assert.strictEqual(countWords("   "), 0);
		assert.strictEqual(countWords("\t\n"), 0);
	});

	it("returns 1 for a single word", () => {
		assert.strictEqual(countWords("hello"), 1);
	});

	it("counts multiple space-separated words", () => {
		assert.strictEqual(countWords("one two three"), 3);
	});

	it("counts words separated by tabs and newlines", () => {
		assert.strictEqual(countWords("one\ttwo\nthree"), 3);
	});

	it("ignores leading and trailing whitespace", () => {
		assert.strictEqual(countWords("  hello world  "), 2);
	});

	it("handles multiple consecutive spaces", () => {
		assert.strictEqual(countWords("one   two"), 2);
	});

	it("ignores standalone punctuation and symbols", () => {
		assert.strictEqual(countWords("one — two - three & four ... | 🎉"), 4);
	});

	it("keeps punctuated words, numbers and accented words whole", () => {
		assert.strictEqual(countWords("don't well-known 3.14 $5 (café) naïve"), 6);
	});

	it("counts each Chinese character as a word, ignoring punctuation", () => {
		assert.strictEqual(countWords("你好，世界。"), 4);
	});

	it("counts each Japanese character as a word", () => {
		assert.strictEqual(countWords("私はコーヒーが好き"), 9);
	});

	it("counts Korean words by spaces", () => {
		assert.strictEqual(countWords("안녕하세요 세계"), 2);
	});

	it("counts mixed Chinese and English text", () => {
		assert.strictEqual(countWords("我用iPhone 15手机"), 6);
	});

	it("counts words in Thai, which has no spaces between words", () => {
		assert.strictEqual(countWords("สวัสดีชาวโลก"), 3);
	});
});

describe("parseMarkdown", () => {
	describe("plain content (no frontmatter)", () => {
		it("counts words in plain text", () => {
			const result = parseMarkdown("Hello world foo bar");
			assert.strictEqual(result.contentWords, 4);
			assert.strictEqual(result.hasFrontmatter, false);
			assert.deepStrictEqual(result.frontmatterFields, []);
		});

		it("returns 0 words for empty document", () => {
			const result = parseMarkdown("");
			assert.strictEqual(result.contentWords, 0);
			assert.strictEqual(result.hasFrontmatter, false);
		});

		it("strips fenced code blocks", () => {
			const result = parseMarkdown("Before\n```\nconst x = 1;\n```\nAfter");
			assert.strictEqual(result.contentWords, 2); // "Before" and "After"
		});

		it("strips inline code", () => {
			const result = parseMarkdown("Use `npm install` to install");
			assert.strictEqual(result.contentWords, 3); // "Use", "to", "install"
		});

		it("strips images but keeps surrounding text", () => {
			const result = parseMarkdown("See ![alt text](image.png) here");
			assert.strictEqual(result.contentWords, 2); // "See", "here"
		});

		it("keeps link text, strips URL", () => {
			const result = parseMarkdown("Visit [my site](https://example.com) now");
			assert.strictEqual(result.contentWords, 4); // "Visit", "my", "site", "now"
		});

		it("strips HTML tags", () => {
			const result = parseMarkdown("Hello <br/> world <em>there</em>");
			assert.strictEqual(result.contentWords, 3); // "Hello", "world", "there"
		});

		it("strips heading markers", () => {
			const result = parseMarkdown("# Title\n## Section\nParagraph text");
			assert.strictEqual(result.contentWords, 4); // "Title", "Section", "Paragraph", "text"
		});

		it("strips bold markers", () => {
			const result = parseMarkdown("This is **very important** text");
			assert.strictEqual(result.contentWords, 5);
		});

		it("strips italic markers", () => {
			const result = parseMarkdown("This is *emphasized* text");
			assert.strictEqual(result.contentWords, 4);
		});

		it("strips strikethrough markers", () => {
			const result = parseMarkdown("This is ~~deleted~~ text");
			assert.strictEqual(result.contentWords, 4);
		});

		it("strips unordered list markers", () => {
			const result = parseMarkdown("- item one\n* item two\n+ item three");
			assert.strictEqual(result.contentWords, 6);
		});

		it("strips ordered list markers", () => {
			const result = parseMarkdown("1. first item\n2. second item");
			assert.strictEqual(result.contentWords, 4);
		});

		it("strips blockquote markers", () => {
			const result = parseMarkdown("> This is a quote");
			assert.strictEqual(result.contentWords, 4);
		});

		it("reports correct contentChars", () => {
			const result = parseMarkdown("Hello world");
			assert.strictEqual(result.contentChars, 11);
		});

		it("counts the whole document when word count boundary tags are not defined", () => {
			const doc = `Intro words
<!-- START-COUNT -->
Middle words here
<!-- END-COUNT -->
Outro words`;
			const result = parseMarkdown(doc);
			assert.strictEqual(result.contentWords, 7);
		});
	});

	describe("Markdown syntax edge cases", () => {
		const cases: [name: string, markdown: string, words: number][] = [
			["thematic breaks", "one\n\n---\n\ntwo\n\n* * *\n\nthree", 3],
			["setext heading underlines", "Title\n===\n\nSection\n---", 2],
			["table pipes and delimiter rows", "| a | b |\n|---|:-:|\n| c | d |\n\nafter", 5],
			["task list checkboxes", "- [ ] do it\n- [x] done", 3],
			["nested blockquote and list markers", "> - one two\n> > three", 3],
			["ordered list markers using parentheses", "1) one two", 2],
			["closing heading markers", "## Title ##", 1],
			["tilde fences", "one\n~~~\nsome code\n~~~\ntwo", 2],
			["longer fences containing shorter ones", "one\n````\n```\nsome code\n```\nmore\n````\ntwo", 2],
			["fences inside list items", "- one\n\n  ```js\n  some code\n  ```\n- two", 2],
			["fences with CRLF line endings", "one\r\n```\r\nsome code\r\n```\r\ntwo", 2],
			["inline code using double backticks", "``some ` code`` one", 1],
			["HTML comments containing >", "one <!-- a > b --> two", 2],
			["images with parentheses in the URL", "one ![alt](b_(c).png) two", 2],
			["linked images", "one [![alt](a.png)](https://example.com) two", 2],
			["reference links and definitions", "[my site][ref]\n\n[ref]: https://example.com \"A title\"", 2],
			["footnote markers but not footnote text", "One[^1]\n\n[^1]: Two three", 3],
		];

		for (const [name, markdown, words] of cases) {
			it(`strips ${name}`, () => {
				assert.strictEqual(parseMarkdown(markdown).contentWords, words);
			});
		}

		it("keeps text between unrelated angle brackets", () => {
			assert.strictEqual(parseMarkdown("a < b and c > d").contentWords, 5);
		});

		it("keeps text between stray backticks in different paragraphs", () => {
			assert.strictEqual(parseMarkdown("a ` b\n\nc d ` e").contentWords, 5);
		});

		it("keeps counting text after an unclosed fence", () => {
			assert.strictEqual(parseMarkdown("one\n```\ntwo three").contentWords, 3);
		});

		it("does not treat underscores inside words as emphasis", () => {
			assert.strictEqual(parseMarkdown("my_snake_case").contentChars, 13);
		});

		it("strips combined and escaped emphasis markers from the character count", () => {
			assert.strictEqual(parseMarkdown("***bold***").contentChars, 4);
			assert.strictEqual(parseMarkdown("_a_ and \\*b\\*").contentChars, 9);
		});

		it("handles repetitive input quickly", () => {
			for (const chunk of ["\n", "a < b ", "![ ", "[a](b ", "*a ", "_a ", "<!-- ", "# ", "> ", "- ", "| "]) {
				const start = Date.now();

				parseMarkdown(chunk.repeat(5000));
				assert.ok(Date.now() - start < 1000, `Too slow for ${JSON.stringify(chunk)}`);
			}
		});
	});

	describe("frontmatter parsing", () => {
		it("handles empty frontmatter", () => {
			const result = parseMarkdown("---\n---\nOne two");
			assert.strictEqual(result.hasFrontmatter, true);
			assert.strictEqual(result.contentWords, 2);
		});

		it("does not end frontmatter at a line that only starts with ---", () => {
			const result = parseMarkdown("---\ntitle: One\n---two\n---\nBody");
			assert.strictEqual(result.contentWords, 1);
		});

		it("excludes block scalar indicators from values", () => {
			for (const indicator of ["|", ">", ">-", "|2+"]) {
				const result = parseMarkdown(`---\ntext: ${indicator}\n  one\n  two\n---\n`);
				assert.strictEqual(result.frontmatterFields[0].value, "one two");
			}
		});

		it("counts list items, indented or not, without their markers", () => {
			for (const indent of ["", "  "]) {
				const result = parseMarkdown(`---\ntags:\n${indent}- one\n${indent}- two\n---\n`);
				assert.strictEqual(result.frontmatterFields[0].value, "one two");
			}
		});

		it("only strips matching quotes around the whole value", () => {
			const result = parseMarkdown("---\ntitle: The dogs'\n---\n");
			assert.strictEqual(result.frontmatterFields[0].value, "The dogs'");
		});

		it("detects frontmatter and separates content", () => {
			const doc = "---\ntitle: My Post\n---\nContent here";
			const result = parseMarkdown(doc);
			assert.strictEqual(result.hasFrontmatter, true);
			assert.strictEqual(result.frontmatterFields.length, 1);
			assert.strictEqual(result.frontmatterFields[0].key, "title");
			assert.strictEqual(result.frontmatterFields[0].value, "My Post");
		});

		it("counts words in frontmatter values", () => {
			const doc = "---\ntitle: Hello World\n---\n";
			const result = parseMarkdown(doc);
			assert.strictEqual(result.frontmatterFields[0].words, 2);
			assert.strictEqual(result.frontmatterFields[0].chars, 11);
		});

		it("parses multiple frontmatter fields", () => {
			const doc = "---\ntitle: My Post\nauthor: Jane Doe\ndate: 2024-01-01\n---\nBody text";
			const result = parseMarkdown(doc);
			assert.strictEqual(result.frontmatterFields.length, 3);
			assert.strictEqual(result.frontmatterFields[0].key, "title");
			assert.strictEqual(result.frontmatterFields[1].key, "author");
			assert.strictEqual(result.frontmatterFields[2].key, "date");
		});

		it("strips quotes from frontmatter values", () => {
			const doc = "---\ntitle: \"Quoted Title\"\n---\n";
			const result = parseMarkdown(doc);
			assert.strictEqual(result.frontmatterFields[0].value, "Quoted Title");
		});

		it("strips single quotes from frontmatter values", () => {
			const doc = "---\ntitle: 'Single Quoted'\n---\n";
			const result = parseMarkdown(doc);
			assert.strictEqual(result.frontmatterFields[0].value, "Single Quoted");
		});

		it("does not count frontmatter content in contentWords", () => {
			const doc = "---\ntitle: Many Words Here\n---\nJust one";
			const result = parseMarkdown(doc);
			assert.strictEqual(result.contentWords, 2); // "Just one"
		});

		it("handles empty frontmatter value", () => {
			const doc = "---\ntitle:\n---\nContent";
			const result = parseMarkdown(doc);
			assert.strictEqual(result.frontmatterFields[0].value, "");
			assert.strictEqual(result.frontmatterFields[0].words, 0);
			assert.strictEqual(result.frontmatterFields[0].chars, 0);
		});

		it("handles multi-line frontmatter value", () => {
			const doc = "---\ndescription: First line\n  continued here\n---\nContent";
			const result = parseMarkdown(doc);
			assert.strictEqual(result.frontmatterFields[0].words, 4);
		});

		it("handles CRLF line endings in frontmatter", () => {
			const doc = "---\r\ntitle: My Post\r\n---\r\nContent";
			const result = parseMarkdown(doc);
			assert.strictEqual(result.hasFrontmatter, true);
			assert.strictEqual(result.frontmatterFields[0].value, "My Post");
		});

		it("does not treat non-leading --- as frontmatter", () => {
			const doc = "Some text\n---\ntitle: Not frontmatter\n---\n";
			const result = parseMarkdown(doc);
			assert.strictEqual(result.hasFrontmatter, false);
		});

		it("counts only content between configured word count boundary tags", () => {
			const doc = `---
begin-word-count: <!-- START-COUNT -->
end-word-count: <!-- END-COUNT -->
---
Ignored intro words
<!-- START-COUNT -->
Count these five words only
<!-- END-COUNT -->
Ignored outro words`;
			const result = parseMarkdown(doc);
			assert.strictEqual(result.contentWords, 5);
		});

		it("counts from the begin tag onward when only begin-word-count is defined", () => {
			const doc = `---
begin-word-count: <!-- START-COUNT -->
---
Ignored intro words
<!-- START-COUNT -->
Count these words
<!-- END-COUNT -->`;
			const result = parseMarkdown(doc);
			assert.strictEqual(result.contentWords, 3);
		});

		it("counts up to the end tag when only end-word-count is defined", () => {
			const doc = `---
end-word-count: <!-- END-COUNT -->
---
Count these words
<!-- END-COUNT -->
Ignored outro words`;
			const result = parseMarkdown(doc);
			assert.strictEqual(result.contentWords, 3);
		});

		it("counts the whole document when a defined marker is not found in the body", () => {
			const doc = `---
begin-word-count: <!-- MISSING-MARKER -->
---
Count all five words here`;
			const result = parseMarkdown(doc);
			assert.strictEqual(result.contentWords, 5);
		});

		it("ignores end marker when it appears before the begin marker in the document", () => {
			const doc = `---
begin-word-count: <!-- START-COUNT -->
end-word-count: <!-- END-COUNT -->
---
<!-- END-COUNT -->
Ignored before start
<!-- START-COUNT -->
Count these three words`;
			const result = parseMarkdown(doc);
			assert.strictEqual(result.contentWords, 4);
		});
	});
});

describe("Hugo shortcodes", () => {
	it("leaves out shortcodes and keeps the text between them", () => {
		assert.strictEqual(parseMarkdown("One {{< figure src=\"/a b.jpg\" alt=\"Not counted\" >}} two.\n\n{{% note\n  title=\"x\" %}}\nThree four.\n{{% /note %}}").contentWords, 4);
		assert.strictEqual(parseMarkdown("Use `{{< x >}}` or {{ this }}").contentWords, 3);
	});
});

describe("TOML frontmatter", () => {
	it("counts each field and leaves all of them out of the content", () => {
		const parsed = parseMarkdown([
			"+++",
			"title = \"My # Title\" # a comment",
			"draft = true",
			"tags = [",
			"  \"One\",",
			"  \"Two Three\",",
			"]",
			"description = \"\"\"",
			"Several lines",
			"of text\"\"\"",
			"",
			"[params]",
			"color = 'dark blue'",
			"note = '''one",
			"two''' # not this",
			"+++",
			"",
			"Body text",
		].join("\n"));

		assert.deepStrictEqual(parsed.frontmatterFields.map(({ key, words }) => [key, words]), [["title", 2], ["draft", 1], ["tags", 3], ["description", 4], ["params.color", 2], ["params.note", 2]]);
		assert.strictEqual(parsed.frontmatterFields[0].value, "My # Title");
		assert.strictEqual(parsed.contentWords, 2);
		assert.ok(parsed.hasFrontmatter);
	});

	it("doesn't mix delimiters", () => {
		assert.ok(!parseMarkdown("+++\ntitle = 1\n---\nBody").hasFrontmatter);
	});
});

describe("syntax inside other syntax", () => {
	const cases: [name: string, markdown: string, words: number][] = [
		["ignores a backtick in a comment", "Text <!-- it`s a note --> then three more words and `code` end.", 7],
		["ignores a fence in a comment", "<!--\n```\n-->\n\nreal words here\n\n```js\ncode\n```\n\nend", 4],
		["ignores a comment and tags in code", "Use `<!--` or `<div>` and `-->` tags", 4],
		["ignores a backtick in a shortcode", "{{< x \"`\" >}} one two `c` three", 3],
		["ignores a closing delimiter in a quoted shortcode parameter", "{{< fig caption=\"x >}} y\" >}} b", 1],
		["ignores a backtick in a URL", "[a](http://x/`b) one and `c d", 5],
		["reads a shortcode in an attribute", "<a href=\"{{< ref \"x y\" >}}\">text</a> b", 2],
		["ends code at a list item", "- use the ` key\n- press it twice\n- then ` again", 8],
		["ends code at a heading", "# The ` key\nsome words here\n# Another ` one", 7],
		["ends code at an empty quote line", "> a ` b\n>\n> c ` d", 4],
	];

	for (const [name, markdown, words] of cases) {
		it(name, () => {
			assert.strictEqual(parseMarkdown(markdown).contentWords, words);
		});
	}
});

describe("HTML", () => {
	const cases: [name: string, markdown: string, words: number][] = [
		["separates words at a line break", "one<br>two<br/>three", 3],
		["separates words at block tags", "<ul><li>one</li><li>two</li></ul>", 2],
		["keeps words with inline tags whole", "f<b>o</b>o", 1],
		["ends an unclosed tag at a blank line", "Hello <a href=\"x\n\nmore text\n\n> quoted here", 7],
		["keeps text between unrelated angle brackets in different paragraphs", "if x <y then stop\n\nA long paragraph here\n\n> quoted text", 11],
		["allows angle brackets in attributes", "<img alt=\"a -> b c\" src=\"x\"> d <i title=\"x < y\">e</i>", 2],
		["leaves out scripts and styles", "Hi\n\n<script>\nvar a;\n\nb();\n</script>\n\n<style>\np { color: red }\n</style>\nBye", 2],
		["leaves out entities for punctuation", "a &mdash; b &#8211; c &#x2014; d", 4],
		["reads entities for spaces and letters", "one&nbsp;two caf&eacute;", 3],
	];

	for (const [name, markdown, words] of cases) {
		it(name, () => {
			assert.strictEqual(parseMarkdown(markdown).contentWords, words);
		});
	}
});

describe("escapes, links and images", () => {
	const cases: [name: string, markdown: string, words: number][] = [
		["keeps escaped tags", "Use \\<div\\> here", 3],
		["keeps an escaped image as a link", "wow \\![a b](http://x) c", 4],
		["reads code after an escaped backslash", "a \\\\`x y` b", 2],
		["allows parentheses in titles", "[a b](/u \"title) here\") ![c d](x.png \"Smile :) now\") e", 3],
		["allows nested parentheses in URLs", "[a b](http://x/a_(b_(c)) \"t u\") c", 3],
		["allows brackets in text", "[a [b] c](http://x \"my title words\") ![a [b [c]]](x.png) d", 4],
		["leaves out definitions over several lines", "[r]:\n  <http://x y>\n  \"T h\"\n\na", 1],
		["leaves out definitions in quotes and lists", "> [r]: /u\n\n- [s]: /u\n\na", 1],
		["leaves out an image that refers to a definition", "![alt text] d\n\n[alt text]: /u.png", 1],
		["keeps an image without a definition", "![alt text] d", 3],
	];

	for (const [name, markdown, words] of cases) {
		it(name, () => {
			assert.strictEqual(parseMarkdown(markdown).contentWords, words);
		});
	}
});

describe("blocks", () => {
	const cases: [name: string, markdown: string, words: number][] = [
		["leaves out indented code", "a\n\n\tcode one\n\n\tcode two\n\nb", 2],
		["keeps indented text in a list", "- one\n\n    still prose here", 4],
		["keeps indented text in a paragraph", "text\n    lazy words", 3],
		["does not close a fence with an indented one", "```\na b\n    ```\nc\n```\nd", 1],
		["ends a fence with the quote it is in", "> ```\n> a\n\nmid words\n\n> ```\n> b\n> ```\nend", 3],
		["leaves out a nested checkbox", "- - [x] b", 1],
		["keeps a number that a sentence wraps before", "It was in\n2024. Then things changed", 7],
		["keeps a number at the start of a tag", "<b>2024. Great year</b>", 3],
		["leaves out numbers of list items", "1. a\n2. b\n\n> 1. c\n> 2. d", 4],
		["leaves out heading attributes", "## My Title {#id .class}\n\n### {Braces} stay", 4],
		["leaves out callout markers", "> [!NOTE]\n> Remember this", 2],
	];

	for (const [name, markdown, words] of cases) {
		it(name, () => {
			assert.strictEqual(parseMarkdown(markdown).contentWords, words);
		});
	}
});

describe("excerpts", () => {
	it("keeps indented text, as the list it is in can be missing", () => {
		assert.strictEqual(parseMarkdown("    one two\n\n    three", false).contentWords, 3);
	});
});

describe("byte order mark", () => {
	it("still finds frontmatter", () => {
		assert.strictEqual(parseMarkdown("\uFEFF---\ntitle: a b\n---\nfoo").contentWords, 1);
	});
});

describe("frontmatter values", () => {
	const yaml: [source: string, value: string][] = [
		["a: My post # a comment", "My post"],
		["a: \"500\" # words", "500"],
		["a: <!-- B --> # start", "<!-- B -->"],
		["a: C# and b#c", "C# and b#c"],
		["a: \"# B\"", "# B"],
		["a: |\n  # B\n  c # d", "# B c # d"],
		["a:\n  # note\n  - \"b # c\" # d\n  - e", "b # c e"],
		["a: 'It''s ok'", "It's ok"],
		["a: \"<b id=\\\"c\\\">\"", "<b id=\"c\">"],
		["a: \"b\n  c\"", "b c"],
		["a: [\nb,\nc # d\n]", "[ b, c ]"],
		["a:\n  - |\n    b c", "b c"],
		["a: [Draft] My post", "[Draft] My post"],
		["begin-word-count: ## Start", "## Start"],
	];

	for (const [source, value] of yaml) {
		it(`reads ${JSON.stringify(source)}`, () => {
			assert.strictEqual(parseMarkdown(`---\n${source}\n---\nBody`).frontmatterFields[0].value, value);
		});
	}

	const toml: [source: string, value: string][] = [
		["a = \"<b id=\\\"c\\\">\"", "<b id=\"c\">"],
		["a = 'b\\c'", "b\\c"],
		["a = [\"b\", \"c\"] # d e", "[\"b\", \"c\"]"],
		["a = [\n  \"b\", # see [c]\n  \"d\"\n]", "[ \"b\", \"d\" ]"],
		["a = [[\"b\"],\n[\"c\"]]", "[[\"b\"], [\"c\"]]"],
		["a = { b = \"c # d\" }", "{ b = \"c # d\" }"],
		["a = \"\"\"b \\\"\"\" c\"\"\"", "b \"\"\" c"],
		["a = \"\"\"b \"c\"\"\"\"", "b \"c\""],
	];

	for (const [source, value] of toml) {
		it(`reads ${JSON.stringify(source)}`, () => {
			assert.strictEqual(parseMarkdown(`+++\n${source}\n+++\nBody`).frontmatterFields[0].value, value);
		});
	}

	it("reads quoted and unusual keys", () => {
		const getKeys = (text: string) => parseMarkdown(text).frontmatterFields.map(({ key }) => key);

		assert.deepStrictEqual(getKeys("---\n\"a\": 1\nmy key: 2\na.b: 3\ntítulo: 4\n2fa: 5\n---\n"), ["a", "my key", "a.b", "título", "2fa"]);
		assert.deepStrictEqual(getKeys("+++\na.\"b c\" = 1\nd . e = 2\n+++\n"), ["a.b c", "d.e"]);
	});
});

describe("long input", () => {
	it("is handled quickly", () => {
		const inputs = ["**a ", "2 *x ", "_a ", "<!-- ", "{{< ", "`` a ` ", "[a](", "<a b=\"", "> ```a\n", "&amp"].map((chunk) => chunk.repeat(20000));

		inputs.push(`# a${" ".repeat(20000)}x`, `+++\na = [\n${"\"x\",\n".repeat(20000)}]\n+++\n`);

		for (const input of inputs) {
			const start = Date.now();

			parseMarkdown(input);
			assert.ok(Date.now() - start < 500, `Too slow for ${JSON.stringify(input.slice(0, 10))}`);
		}
	});
});
