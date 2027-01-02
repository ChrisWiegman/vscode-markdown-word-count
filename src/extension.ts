import * as vscode from "vscode";
import { ParsedMarkdown, parseMarkdown } from "./parser";

interface WordCountLimits {
	minWords: number;
	maxWords: number;
}

interface ActiveMarkdown {
	document: vscode.TextDocument;
	// Only set when the document is open in a regular text editor. Custom
	// editors (such as VS Code's built-in Markdown Editor) render inside a
	// webview and do not expose their selection to other extensions.
	editor?: vscode.TextEditor;
}

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

// Custom editors that always present their document as Markdown, even when the
// underlying file has a different language (the built-in Markdown Editor can
// also open .txt files, for example).
const MARKDOWN_CUSTOM_EDITOR_VIEW_TYPES = new Set([
	"vscode.markdown.editor",
	"vscode.markdown.preview.editor",
]);

const MARKDOWN_FILE_EXTENSION_RE = /\.(md|mkd|mkdn|mdwn|mdown|markdown|markdn|mdtxt|mdtext)$/i;

function validHexColor(value: string, fallback: string): string {
	return HEX_COLOR_RE.test(value) ? value : fallback;
}

// Returns undefined when the field is missing or is not a valid limit, so the
// configured setting applies. An explicit 0 disables the limit for the document.
function getFrontmatterWordCountLimit(parsed: ParsedMarkdown, key: string): number | undefined {
	const value = parsed.frontmatterFields.find((item) => item.key === key)?.value ?? "";

	// Large numbers can be grouped, as in 1_000 or 1,000
	return /^\+?(?:\d+(?:_\d+)*|\d{1,3}(?:,\d{3})+)$/.test(value) ? Number(value.replace(/[_,]/g, "")) : undefined;
}

function getWordCountLimits(parsed: ParsedMarkdown, config: vscode.WorkspaceConfiguration): WordCountLimits {
	const configuredMinWords = config.get<number>("minWordCount", 0);
	const configuredMaxWords = config.get<number>("maxWordCount", 0);
	const frontmatterMinWords = getFrontmatterWordCountLimit(parsed, "min-word-count");
	const frontmatterMaxWords = getFrontmatterWordCountLimit(parsed, "max-word-count");

	return {
		minWords: frontmatterMinWords ?? configuredMinWords,
		maxWords: frontmatterMaxWords ?? configuredMaxWords,
	};
}

function getSelectedText(editor: vscode.TextEditor): string {
	return editor.selections
		.filter((selection) => !selection.isEmpty)
		.map((selection) => editor.document.getText(selection))
		.join("\n");
}

function findOpenDocument(uri: vscode.Uri): vscode.TextDocument | undefined {
	const target = uri.toString();

	return vscode.workspace.textDocuments.find((document) => document.uri.toString() === target);
}

function isCountableCustomEditorDocument(document: vscode.TextDocument, viewType: string): boolean {
	return document.languageId === "markdown" || MARKDOWN_CUSTOM_EDITOR_VIEW_TYPES.has(viewType);
}

function getActiveCustomEditorInput(): vscode.TabInputCustom | undefined {
	const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;

	return input instanceof vscode.TabInputCustom ? input : undefined;
}

function pluralize(count: number, noun: string): string {
	return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function formatCounts(words: number, chars: number): string {
	return `${pluralize(words, "word")}, ${pluralize(chars, "char")}`;
}

function buildDetails(parsed: ParsedMarkdown, selectedParsed?: ParsedMarkdown): string[] {
	const lines: string[] = [];

	lines.push(`Content: ${formatCounts(parsed.contentWords, parsed.contentChars)}`);

	if (selectedParsed) {
		lines.push(`Selection: ${formatCounts(selectedParsed.contentWords, selectedParsed.contentChars)}`);
	}

	if (parsed.hasFrontmatter && parsed.frontmatterFields.length > 0) {
		lines.push("");
		lines.push("Frontmatter:");

		for (const field of parsed.frontmatterFields) {
			lines.push(`  ${field.key}: ${formatCounts(field.words, field.chars)}`);
		}
	}

	return lines;
}

// VS Code collapses line breaks in notifications, so the tooltip's layout would
// run together there. Use visible separators instead.
function buildDetailsMessage(parsed: ParsedMarkdown, selectedParsed?: ParsedMarkdown): string {
	return buildDetails(parsed, selectedParsed)
		.filter((line) => line !== "")
		.map((line) => line.trim())
		.join(" | ")
		.replace("Frontmatter: | ", "Frontmatter: ");
}

/** What other extensions can use. Only add to a version. Anything else needs a new one. */
export interface ExtensionApi {
	readonly version: 1;
	/** Counts the words of a Markdown document the way the status bar does. */
	countWords(markdown: string): number;
	readonly statusBarItem: vscode.StatusBarItem;
}

export function activate(context: vscode.ExtensionContext): ExtensionApi {
	const statusBarItem = vscode.window.createStatusBarItem(
		vscode.StatusBarAlignment.Left,
		0,
	);

	statusBarItem.name = "Markdown Word Count";
	statusBarItem.command = "markdownWordCount.showDetails";

	context.subscriptions.push(statusBarItem);

	// URIs we have asked VS Code to load because a custom editor that does not
	// keep a TextDocument open (e.g. a CustomEditorProvider) is showing them.
	const pendingDocumentLoads = new Set<string>();

	// What those loads returned. On a case-insensitive file system that can be
	// a document that is already open under a URI with different casing.
	const loadedDocuments = new Map<string, vscode.TextDocument>();

	function findCustomEditorDocument(uri: vscode.Uri): vscode.TextDocument | undefined {
		const loaded = loadedDocuments.get(uri.toString());

		return findOpenDocument(uri) ?? (loaded?.isClosed ? undefined : loaded);
	}

	function loadDocumentForCustomEditor(input: vscode.TabInputCustom): void {
		const { uri, viewType } = input;
		const key = uri.toString();
		const isMarkdown = MARKDOWN_CUSTOM_EDITOR_VIEW_TYPES.has(viewType) || MARKDOWN_FILE_EXTENSION_RE.test(uri.path);

		if (pendingDocumentLoads.has(key) || !isMarkdown) {
			return;
		}

		pendingDocumentLoads.add(key);

		vscode.workspace.openTextDocument(uri).then(
			(document) => {
				pendingDocumentLoads.delete(key);
				loadedDocuments.set(key, document);
				updateStatusBar();
			},
			() => {
				// Leave the URI marked as pending so we do not retry a file
				// that cannot be read as text on every event. Closing its tab
				// clears the mark.
			},
		);
	}

	function resolveActiveMarkdown(): ActiveMarkdown | undefined {
		const customInput = getActiveCustomEditorInput();

		if (customInput) {
			const document = findCustomEditorDocument(customInput.uri);

			if (!document) {
				loadDocumentForCustomEditor(customInput);
				return undefined;
			}

			return isCountableCustomEditorDocument(document, customInput.viewType)
				? { document }
				: undefined;
		}

		const editor = vscode.window.activeTextEditor;

		if (editor && editor.document.languageId === "markdown") {
			return { document: editor.document, editor };
		}

		return undefined;
	}

	function parseActiveMarkdown(active: ActiveMarkdown): { parsed: ParsedMarkdown; selectedParsed?: ParsedMarkdown } {
		const parsed = parseMarkdown(active.document.getText());
		const selectedText = active.editor ? getSelectedText(active.editor) : "";
		const selectedParsed = selectedText ? parseMarkdown(selectedText, false) : undefined;

		return { parsed, selectedParsed };
	}

	function updateStatusBar(): void {
		const active = resolveActiveMarkdown();

		if (!active) {
			statusBarItem.hide();
			return;
		}

		const { parsed, selectedParsed } = parseActiveMarkdown(active);
		const wordCount = parsed.contentWords;

		const config = vscode.workspace.getConfiguration("markdownWordCount", active.document);
		const { minWords, maxWords } = getWordCountLimits(parsed, config);
		const colorBelowMin = validHexColor(config.get<string>("colorBelowMin", "#f44747"), "#f44747");
		const colorAboveMax = validHexColor(config.get<string>("colorAboveMax", "#f44747"), "#f44747");
		const colorInRange = validHexColor(config.get<string>("colorInRange", "#89d185"), "#89d185");

		const hasMin = minWords > 0;
		const hasMax = maxWords > 0;

		let color: string | undefined;
		let arrow = "";

		if (hasMin || hasMax) {
			const belowMin = hasMin && wordCount < minWords;
			const aboveMax = hasMax && wordCount > maxWords;

			if (belowMin) {
				color = colorBelowMin;

				if (hasMax) arrow = "↓ ";
			} else if (aboveMax) {
				color = colorAboveMax;

				if (hasMin) arrow = "↑ ";
			} else {
				color = colorInRange;
			}
		}

		statusBarItem.color = color;

		const countText = selectedParsed
			? `${wordCount} / ${selectedParsed.contentWords}`
			: `${wordCount}`;

		statusBarItem.text = `$(book) ${arrow}${countText} ${!selectedParsed && wordCount === 1 ? "Word" : "Words"}`;
		statusBarItem.tooltip = buildDetails(parsed, selectedParsed).join("\n");

		statusBarItem.show();
	}

	// Register command to show a detail panel in an information message
	context.subscriptions.push(
		vscode.commands.registerCommand("markdownWordCount.showDetails", () => {
			const active = resolveActiveMarkdown();

			if (!active) {
				return;
			}

			const { parsed, selectedParsed } = parseActiveMarkdown(active);

			vscode.window.showInformationMessage(buildDetailsMessage(parsed, selectedParsed));
		}),
	);

	context.subscriptions.push(
		vscode.window.onDidChangeActiveTextEditor(() => updateStatusBar()),
		vscode.window.tabGroups.onDidChangeTabs((event) => {
			for (const { input } of event.closed) {
				if (input instanceof vscode.TabInputCustom) {
					pendingDocumentLoads.delete(input.uri.toString());
					loadedDocuments.delete(input.uri.toString());
				}
			}

			updateStatusBar();
		}),
		vscode.window.tabGroups.onDidChangeTabGroups(() => updateStatusBar()),
		// A custom editor's tab can become active before its TextDocument has
		// been synced to the extension host, so refresh once it arrives.
		vscode.workspace.onDidOpenTextDocument(() => updateStatusBar()),
		// VS Code closes documents that no text editor is using after a few
		// minutes. Refreshing reloads one that a custom editor still shows, so
		// that changes on disk keep being picked up.
		vscode.workspace.onDidCloseTextDocument(() => updateStatusBar()),
	);

	context.subscriptions.push(
		vscode.workspace.onDidChangeTextDocument((event) => {
			if (event.document === resolveActiveMarkdown()?.document) {
				updateStatusBar();
			}
		}),
	);

	let selectionDebounceTimer: ReturnType<typeof setTimeout> | undefined;

	context.subscriptions.push({
		dispose: () => {
			if (selectionDebounceTimer !== undefined) {
				clearTimeout(selectionDebounceTimer);
			}
		},
	});

	context.subscriptions.push(
		vscode.window.onDidChangeTextEditorSelection((event) => {
			if (event.textEditor === vscode.window.activeTextEditor) {
				if (selectionDebounceTimer !== undefined) {
					clearTimeout(selectionDebounceTimer);
				}

				selectionDebounceTimer = setTimeout(() => {
					selectionDebounceTimer = undefined;
					updateStatusBar();
				}, 50);
			}
		}),
	);

	context.subscriptions.push(
		vscode.workspace.onDidChangeConfiguration((event: vscode.ConfigurationChangeEvent) => {
			if (event.affectsConfiguration("markdownWordCount")) {
				updateStatusBar();
			}
		}),
	);

	// Initialize for currently open editor
	updateStatusBar();

	return { version: 1, countWords: (markdown) => parseMarkdown(markdown).contentWords, statusBarItem };
}

export function deactivate(): void {
	// intentionally empty
}
