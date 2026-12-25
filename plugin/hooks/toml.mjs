/**
 * Reads TOML whole. A key can be written in many ways, so no line of a config.toml says by itself which
 * table it is in.
 *
 * @typedef {string | number | boolean | Array<Value> | Table} Value
 * @typedef {Map<string, Value>} Table
 */

const SPACE = /[ \t]*/y;

/** Spaces, line ends and comments. */
const BLANK = /(?:[ \t\r\n]|#[^\n]*)*/y;

/** What may follow a header or a value on its line. */
const LINE_END = /[ \t]*(?:#[^\n]*)?(?:\r?\n|$)/y;
const BARE_KEY = /[\w-]+/y;
const LONG_BASIC = /"""(?:\r?\n)?((?:[^"\\]|\\[^]|"(?!""))*)"""("{0,2})/y;
const LONG_LITERAL = /'''(?:\r?\n)?((?:[^']|'(?!''))*)'''('{0,2})/y;
const BASIC = /"((?:[^"\\\n]|\\[^\n])*)"/y;
const LITERAL = /'([^'\n]*)'/y;

/** A number, a boolean, a date or a time: a date may have a space before its time. */
const PLAIN = /\d{4}-\d\d-\d\d \d\d:[^\s,\]}#]*|[^\s,\]}#="']+/y;

const ESCAPE =
	/\\(?:u([\dA-Fa-f]{4})|U([\dA-Fa-f]{8})|x([\dA-Fa-f]{2})|([ \t]*\r?\n[ \t\r\n]*)|([^]))/g;

const ESCAPED = new Map([
	["b", "\b"],
	["t", "\t"],
	["n", "\n"],
	["f", "\f"],
	["r", "\r"],
	["e", "\u001B"],
	['"', '"'],
	["\\", "\\"],
]);

/**
 * @param {Value | undefined} value
 * @returns {value is Table}
 */
export const isTable = (value) => value === Object(value) && !Array.isArray(value);

/**
 * A value as text, or `undefined` for a table, a list or none.
 *
 * @param {Value | undefined} value
 */
export const textOf = (value) =>
	value === undefined || isTable(value) || Array.isArray(value) ? undefined : `${value}`;

/** @param {string} text */
const unescaped = (text) =>
	text.replaceAll(ESCAPE, (_, short, long, byte, fold, letter) => {
		if (fold !== undefined) {
			return "";
		}

		const code = short ?? long ?? byte;

		if (code !== undefined) {
			return String.fromCodePoint(Number.parseInt(code, 16));
		}

		const character = ESCAPED.get(letter);

		if (character === undefined) {
			throw new Error(`\\${letter} is no escape.`);
		}

		return character;
	});

/**
 * The table a key names in another, made where it isn't there. In an array of tables it is the last.
 *
 * @param {Table} table
 * @param {string} key
 * @returns {Table}
 */
const tableIn = (table, key) => {
	const there = table.get(key);

	if (there === undefined) {
		/** @type {Table} */
		const made = new Map();
		table.set(key, made);

		return made;
	}

	const last = Array.isArray(there) ? there.at(-1) : there;

	if (!isTable(last)) {
		throw new Error(`${key} is no table.`);
	}

	return last;
};

/**
 * @param {Table} table
 * @param {ReadonlyArray<string>} path
 * @param {Value} value
 */
const put = (table, path, value) => {
	const into = path.slice(0, -1).reduce(tableIn, table);
	const key = path.at(-1) ?? "";

	if (into.has(key)) {
		throw new Error(`${key} is there twice.`);
	}

	into.set(key, value);
};

/**
 * @param {string} raw
 * @returns {Value}
 */
const plain = (raw) => {
	if (raw === "true" || raw === "false") {
		return raw === "true";
	}

	if (!/^[+-]?(?:\d|inf$|nan$)/.test(raw)) {
		throw new Error(`${raw} is no value.`);
	}

	const number = Number(raw.replaceAll("_", ""));

	// A date, a time, `inf` and `nan` are given as they are written: nothing here reads one.
	return Number.isNaN(number) ? raw : number;
};

/**
 * @param {string} source
 * @returns {Table} Everything the text says. Throws where it isn't TOML.
 */
export const parseToml = (source) => {
	const text = source.replace(/^\uFEFF/, "");
	let at = 0;

	/** @param {RegExp} pattern A sticky one. */
	const take = (pattern) => {
		pattern.lastIndex = at;
		const found = pattern.exec(text);

		if (found !== null) {
			at = pattern.lastIndex;
		}

		return found;
	};

	/** @param {string} mark */
	const takes = (mark) => {
		const isThere = text.startsWith(mark, at);

		if (isThere) {
			at += mark.length;
		}

		return isThere;
	};

	/** @param {boolean} isThere */
	const need = (isThere) => {
		if (!isThere) {
			throw new Error(`Not TOML, at character ${at}.`);
		}
	};

	/** @returns {string | undefined} */
	const short = () => {
		const basic = take(BASIC);

		return basic === null ? take(LITERAL)?.[1] : unescaped(basic[1] ?? "");
	};

	/** @returns {string | undefined} */
	const string = () => {
		const basic = take(LONG_BASIC);

		if (basic !== null) {
			return unescaped(basic[1] ?? "") + basic[2];
		}

		const literal = take(LONG_LITERAL);

		return literal === null ? short() : `${literal[1]}${literal[2]}`;
	};

	/** A key's dotted parts. */
	const key = () => {
		/** @type {Array<string>} */
		const parts = [];

		do {
			take(SPACE);
			const part = short() ?? take(BARE_KEY)?.[0];

			if (part === undefined) {
				throw new Error(`No key at character ${at}.`);
			}

			parts.push(part);
			take(SPACE);
		} while (takes("."));

		return parts;
	};

	/** @param {Table} table A key, and the value it has in the table. */
	const pair = (table) => {
		const path = key();
		need(takes("="));
		take(SPACE);
		put(table, path, value());
	};

	/**
	 * What is between two brackets, with commas between.
	 *
	 * @param {string} close
	 * @param {() => void} one
	 */
	const list = (close, one) => {
		take(BLANK);

		while (!takes(close)) {
			one();
			take(BLANK);

			if (!takes(",")) {
				need(takes(close));

				return;
			}

			take(BLANK);
		}
	};

	/** @returns {Value} */
	const value = () => {
		const written = string();

		if (written !== undefined) {
			return written;
		}

		if (takes("[")) {
			/** @type {Array<Value>} */
			const items = [];
			list("]", () => items.push(value()));

			return items;
		}

		if (takes("{")) {
			/** @type {Table} */
			const inline = new Map();
			list("}", () => pair(inline));

			return inline;
		}

		return plain(take(PLAIN)?.[0] ?? "");
	};

	/** @type {Table} */
	const root = new Map();
	let table = root;
	take(BLANK);

	while (at < text.length) {
		if (takes("[[")) {
			const path = key();
			need(takes("]]"));
			const into = path.slice(0, -1).reduce(tableIn, root);
			const name = path.at(-1) ?? "";
			const before = into.get(name);
			table = new Map();

			// Put onto the list there is: a file can have a great many of them.
			if (before === undefined) {
				into.set(name, [table]);
			} else if (Array.isArray(before)) {
				before.push(table);
			} else {
				throw new Error(`${name} is no list.`);
			}
		} else if (takes("[")) {
			const path = key();
			need(takes("]"));
			table = path.reduce(tableIn, root);
		} else {
			pair(table);
		}

		need(take(LINE_END) !== null);
		take(BLANK);
	}

	return root;
};
