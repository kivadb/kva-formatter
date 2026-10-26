import { test } from "node:test";
import assert from "node:assert/strict";
import { format, formatCommand } from "../src/format";
import { lint } from "../src/lint";

// -- formatting -------------------------------------------------------------------

test("spacing between words is normalized", () => {
  assert.equal(formatCommand('set   user:1    "Amani"   ttl  60'), 'set user:1 "Amani" ttl 60');
  assert.equal(formatCommand("create index on client:( ville )"), "create index on client: (ville)");
  assert.equal(formatCommand("range \"a\" to \"b\" return nom ,age"), 'range "a" to "b" return nom, age');
});

test("comparisons of a where get spaces", () => {
  assert.equal(formatCommand('get where client:*.age>30 and ville="Goma"'), 'get where client:*.age > 30 and ville = "Goma"');
  assert.equal(formatCommand("count where user:*.role!=\"dev\""), 'count where user:*.role != "dev"');
  assert.equal(formatCommand("get where a:*.n>=1 or n<=-2"), "get where a:*.n >= 1 or n <= -2");
});

test("keywords take one case; keys, fields and values keep theirs", () => {
  assert.equal(formatCommand('SET Pays "RDC" TTL 60 IF NOT EXISTS'), 'set Pays "RDC" ttl 60 if not exists');
  assert.equal(formatCommand("GET WHERE Client:*.Ville = \"Goma\" OR Vip = TRUE LIMIT 5 RETURN Nom"), 'get where Client:*.Ville = "Goma" or Vip = TRUE limit 5 return Nom');
  assert.equal(formatCommand("Create Vector Index On doc: (embedding) Using HNSW Metric Cosine"), "create vector index on doc: (embedding) using hnsw metric cosine");
  assert.equal(formatCommand("Avg order:*.total Group By City"), "avg order:*.total group by City");
  assert.equal(formatCommand("set ttl:1 1", "upper"), "SET ttl:1 1");
  assert.equal(formatCommand("Set a 1 And b 2", "preserve"), "Set a 1 And b 2");
});

test("a key named like a keyword is never changed", () => {
  // `Index`, `Using` and `Or` are not reserved: they can be keys.
  assert.equal(formatCommand("SET Index 1 AND Using 2"), "set Index 1 and Using 2");
  assert.equal(formatCommand("get Or"), "get Or");
  // After return come field names.
  assert.equal(formatCommand("get where t:*.a = 1 return Limit, Count"), "get where t:*.a = 1 return Limit, Count");
});

test("strings, documents and Lua code are kept as written", () => {
  assert.equal(formatCommand('set note "a   b  WHERE  x>1"'), 'set note "a   b  WHERE  x>1"');
  assert.equal(formatCommand('set d {"a":   1,"WHERE":"x"}'), 'set d {"a":   1,"WHERE":"x"}');
  assert.equal(formatCommand("EVAL 'return   KIVA.get(ARGV[1])'   compte:amani  TRUE"), "eval 'return   KIVA.get(ARGV[1])' compte:amani TRUE");
  assert.equal(formatCommand('PRINT "Total ${prix * 2}" , Total'), 'print "Total ${prix * 2}", Total');
});

test("a whole file", () => {
  const before = [
    "",
    "",
    "   # Data of the shop   ",
    "SET parametre:devise   \"CDF\"    ",
    "",
    "",
    "",
    "  set produit:001 {  ",
    '  "nom": "Riz",   ',
    '  "prix": 45000',
    "}  TTL 60",
    "-- queries",
    "get where produit:*.prix>1000 return nom",
    "",
  ].join("\n");
  const after = [
    "# Data of the shop",
    'set parametre:devise "CDF"',
    "",
    "set produit:001 {",
    '  "nom": "Riz",',
    '  "prix": 45000',
    "} ttl 60",
    "-- queries",
    "get where produit:*.prix > 1000 return nom",
    "",
  ].join("\n");
  assert.equal(format(before), after);
  assert.equal(format(after), after, "formatting twice changes nothing");
});

test("line endings are kept, and an unclosed document is left alone", () => {
  assert.equal(format("set a 1\r\nGET a\r\n"), "set a 1\r\nget a\r\n");
  assert.equal(format("SET x {\n  \"a\": 1   \n"), "SET x {\n  \"a\": 1\n");
});

// -- problems ---------------------------------------------------------------------

const messages = (src: string) => lint(src).map((p) => [p.line, p.message.split(":")[0].split(".")[0]]);

test("a correct file has no problem", () => {
  const src = [
    "# ok",
    'set user:1 {"nom": "Amani"} and age 30 and `get` "x"',
    "set number poids 70 ttl 60 if not exists",
    "set logo 0x89504E47 and flag true and rien null",
    "update age 31",
    "get user:1.nom and age",
    "get where user:*.age > 3",
    "del all keys",
    'set doc {\n  "a": 1\n}',
    "eval 'return 1' x",
    "has a and has b",
    "set a 1 and set b 2",
  ].join("\n");
  assert.deepEqual(lint(src), []);
});

test("the usual mistakes are found where they are", () => {
  const src = ["setx a 1", "set capitale Kinshasa", "set 44 1", "set get 1", 'set "nom" 1', "set x 1 and y oups and z 3", 'set note "never closed', "set z {", '  "a": 1'].join("\n");
  const p = lint(src);
  assert.deepEqual(
    p.map((x) => [x.line, x.start, x.end]),
    [
      [0, 0, 4],
      [1, 13, 21],
      [2, 4, 6],
      [3, 4, 7],
      [4, 4, 9],
      [5, 14, 18],
      [6, 9, 22],
      [7, 0, 7],
    ],
  );
  assert.match(p[0].message, /Unknown command 'setx'/);
  assert.match(p[1].message, /String values like 'Kinshasa' must be quoted/);
  assert.match(p[2].message, /purely numeric/);
  assert.match(p[3].message, /reserved keyword/);
  assert.match(p[4].message, /Keys cannot use quotes/);
  assert.match(p[5].message, /'oups'/);
  assert.match(p[6].message, /never closed/);
  assert.match(p[7].message, /opens a \{ or \[ that is never closed/);
  assert.ok(messages("GET a").length === 0);
});
