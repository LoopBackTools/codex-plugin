import { describe, expect, it } from "vitest";
import type { Value } from "../plugin/hooks/toml.mjs";
import { isTable, parseToml } from "../plugin/hooks/toml.mjs";

/** A value of a config.toml, with its tables as objects. */
type Plain = string | number | boolean | ReadonlyArray<Plain> | { readonly [key: string]: Plain };

/** What a config.toml says, as plain objects, to compare it with. */
const plain = (value: Value): Plain => {
	if (isTable(value)) {
		return Object.fromEntries([...value].map(([key, one]) => [key, plain(one)]));
	}

	return Array.isArray(value) ? value.map((one) => plain(one)) : value;
};

const read = (...lines: ReadonlyArray<string>) => plain(parseToml(lines.join("\n")));

const SERVER = { mcp_servers: { loopback: { url: "x" } } };

describe("TOML", () => {
	it.each([
		["a table", ["[mcp_servers.loopback]", 'url = "x" # ours']],
		["a table with spaces", ["  [ mcp_servers . loopback ] # one", '  url="x"']],
		["quoted keys", ['[mcp_servers."loopback"]', "'url' = 'x'"]],
		["a key with escapes", [String.raw`["mcp_server\u0073"."\U0000006coopback"]`, 'url = "x"']],
		["an inline table", ["[mcp_servers]", 'loopback = { url = "x" }']],
		["inline tables in each other", ['mcp_servers = { loopback = { "url" = "x" } }']],
		["an inline table over lines", ["mcp_servers = {", " loopback.url = 'x', # it", "}"]],
		["dotted keys", ['mcp_servers . loopback . url = "x"']],
		["a dotted key in its table", ["[mcp_servers]", 'loopback.url = "x"']],
		["Windows line ends", ["[mcp_servers.loopback]\r", 'url = "x"\r', ""]],
		["a long string", ["[mcp_servers.loopback]", 'url = """', 'x"""']],
		["a long string folded", ["[mcp_servers.loopback]", 'url = """\\', '   x"""']],
		["a long literal", ["[mcp_servers.loopback]", "url = '''x'''"]],
		["a byte order mark", ['\uFEFFmcp_servers.loopback.url = "x"']],
	])("reads %s", (_, lines) => {
		expect(read(...lines)).toEqual(SERVER);
	});

	it("reads every kind of value", () => {
		expect(
			read(
				"seconds = 3_600",
				"half = 0.5",
				"hex = 0xff",
				"on = true",
				"off = false",
				"day = 2026-12-25",
				"moment = 2026-12-25 08:00:00Z",
				"most = -inf",
				"list = [ 1, 'two', # a comment, with a ]",
				"  [3], { four = 4 }, ]",
				"none = []",
				"empty = {}",
			),
		).toEqual({
			seconds: 3600,
			half: 0.5,
			hex: 255,
			on: true,
			off: false,
			day: "2026-12-25",
			moment: "2026-12-25 08:00:00Z",
			most: "-inf",
			list: [1, "two", [3], { four: 4 }],
			none: [],
			empty: {},
		});
	});

	it("keeps what a string says apart from what the file does", () => {
		expect(
			read(
				'note = """',
				"[mcp_servers.loopback]",
				'url = "x"',
				'"""',
				"other = '[mcp_servers.loopback]'",
				'quotes = """"two"" """',
				'end = """a"""""',
			),
		).toEqual({
			note: '[mcp_servers.loopback]\nurl = "x"\n',
			other: "[mcp_servers.loopback]",
			quotes: '"two"" ',
			end: 'a""',
		});
	});

	it("reads arrays of tables, and a table in the last of one", () => {
		expect(read("[[a.b]]", "c = 1", "[[a.b]]", "[a.b.d]", "e = 2")).toEqual({
			a: { b: [{ c: 1 }, { d: { e: 2 } }] },
		});
	});

	it.each([
		["a key with no value", ["url ="]],
		["a value with no quotes", ["url = x"]],
		["a string that doesn't end", ['url = "x']],
		["a long string that doesn't end", ['url = """x"']],
		["a header that doesn't end", ["[mcp_servers"]],
		["more after a value", ['url = "x" y']],
		["a key there twice", ["url = 'x'", "url = 'y'"]],
		["a table that is a string", ["a = 'x'", "[a.b]"]],
		["an escape that is none", [String.raw`url = "\q"`]],
		["a list that doesn't end", ["a = [1, 2"]],
		["words", ["Not TOML at all."]],
	])("throws on %s", (_, lines) => {
		expect(() => read(...lines)).toThrow(Error);
	});
});
