import test from "node:test";
import assert from "node:assert/strict";
import { replacePhrase, translationStrings } from "../src/translation.ts";

test("a single correction preserves spacing, escaping and the other translations", () => {
  const source = '{\n  "name": "Nøme",\n  "other": "☕"\n}\n';
  const strings = translationStrings(source);
  assert.equal(
    replacePhrase(strings, "name", 'Il "nome"'),
    source.replace("Nøme", 'Il \\"nome\\"'),
  );
  assert.equal(strings.name, "Nøme");
  assert.throws(() => replacePhrase(strings, "missing", "text"));
  assert.throws(() => replacePhrase(strings, "name", " "));
});

test("the phrase editor rejects incompatible formatting and missing interpolation tokens", () => {
  for (const text of [
    "{",
    "{}",
    "[]\n",
    "null\n",
    '{\n  "a": 1\n}\n',
    '{\n  "a": "b",\n  "a": "c"\n}\n',
  ])
    assert.throws(() => translationStrings(text));
  const strings = { tip: "Open <1>{{name}}</1> in {{place}} and {{place}}" };
  for (const text of [
    "Open {{name}}",
    "<1>{{name}}</1> in {{place}}",
    "<1>{{name}}</2> {{place}} {{place}}",
    "</1>{{name}}<1> {{place}} {{place}}",
  ])
    assert.throws(() => replacePhrase(strings, "tip", text), /placeholders/);
  assert.ok(replacePhrase(strings, "tip", "{{place}} {{place}} <1>{{name}}</1>"));
});
