"""Offline contract tests: extraction, translation integrity, resume and HTML output."""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

SPEC = importlib.util.spec_from_file_location("reader", Path(__file__).with_name("reader.py"))
reader = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(reader)

PAPER = '''<!doctype html><title>A paper</title><nav>Ignore this menu</nav>
<article class="ltx_document"><h1>A paper</h1><div class="ltx_authors">Jane Doe</div>
<div class="ltx_abstract" id="abstract1"><h6>Abstract</h6><p id="intro">We use
<math alttext="n=19"><mi>n</mi><mo>=</mo><mn>19</mn></math> examples and report 0.37
<cite><a href="#ref1">Smith, 2025</a></cite>.
<span class="ltx_note" id="fn1"><sup class="ltx_note_mark">1</sup><span class="ltx_note_outer"><span class="ltx_note_content">A useful note.</span></span></span></p></div>
<section id="S1"><h2>1 Introduction</h2><p>Our estimate is 58%, not 85%.</p>
<figure><img src="data:image/png;base64,iVBORw0KGgo=" alt="An example"><figcaption>Figure 1: An example.</figcaption></figure>
<table><tr><th>Theme</th><th>Score</th></tr><tr><td>Quality</td><td>0.37</td></tr></table>
<pre>print("keep code")</pre><script>alert('BAD')</script><p onclick="BAD()">A safe paragraph.</p></section>
<div class="ltx_bibliography"><h2>References</h2><ul class="ltx_biblist"><li id="ref1">Smith. An English title. 2025.</li></ul></div></article>'''


class ReaderTests(unittest.TestCase):
    def setUp(self):
        temp_root = Path.cwd() / "work" / "reader-tests"
        temp_root.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=temp_root)
        self.job = Path(self.temp.name) / "job"
        self.manifest = reader.prepare_html(PAPER, "https://example.org/paper", self.job)

    def tearDown(self):
        self.temp.cleanup()

    def translated(self, items):
        return {"job_id": self.manifest["job_id"], "items": [
            {"id": x["id"], "source_hash": x["source_hash"],
             "translation": "譯文：" + x["source"]} for x in items]}

    def test_extraction_retains_math_links_footnotes_and_bibliography(self):
        sources = [x["source"] for x in self.manifest["segments"]]
        self.assertIn("Abstract", sources)
        self.assertIn("A useful note.", sources)
        self.assertNotIn("Jane Doe", sources)
        self.assertFalse(any("An English title" in x for x in sources))
        math_segment = next(x for x in self.manifest["segments"] if "examples" in x["source"])
        self.assertEqual(len(math_segment["protected"]), 3)
        self.assertNotIn("n=19", math_segment["source"])
        self.assertEqual(self.manifest["stats"]["math_count"], 1)

    def test_missing_duplicate_unknown_and_stale_rows_rejected_atomically(self):
        items = self.manifest["segments"][:2]
        for mutation in ("duplicate", "unknown", "stale", "empty"):
            b = self.translated(items)
            if mutation == "duplicate": b["items"].append(b["items"][0])
            if mutation == "unknown": b["items"][0]["id"] = "missing"
            if mutation == "stale": b["items"][0]["source_hash"] = "bad"
            if mutation == "empty": b["items"][1]["translation"] = ""
            with self.assertRaises(reader.ReaderError): reader.import_batch(self.job, b)
        self.assertEqual(reader.status(self.job)["translated"], 0)

    def test_token_and_number_integrity(self):
        seg = next(x for x in self.manifest["segments"] if "examples" in x["source"])
        b = self.translated([seg])
        b["items"][0]["translation"] = b["items"][0]["translation"].replace("⟦P0⟧", "")
        with self.assertRaises(reader.ReaderError): reader.import_batch(self.job, b)
        b = self.translated([seg])
        b["items"][0]["translation"] = b["items"][0]["translation"].replace("0.37", "0.73")
        with self.assertRaises(reader.ReaderError): reader.import_batch(self.job, b)

    def test_digits_next_to_chinese_and_tokens_are_counted_separately(self):
        seg = {"id": "test", "source": "We report 58%, not 85%.", "protected": {}}
        reader.validate_translation(seg, "我們報告58%，而非85%。")
        seg = {"id": "test", "source": "12⟦P0⟧34 examples", "protected": {"⟦P0⟧": "<math><mi>n</mi></math>"}}
        reader.validate_translation(seg, "12 ⟦P0⟧ 34 個範例")

    def test_resume_and_conflicting_import(self):
        first = reader.make_batch(self.job, max_items=2)
        reader.import_batch(self.job, self.translated(first["items"]))
        second = reader.make_batch(self.job, max_items=2)
        self.assertTrue(set(x["id"] for x in first["items"]).isdisjoint(x["id"] for x in second["items"]))
        reader.import_batch(self.job, self.translated(first["items"]))
        bad = self.translated(first["items"])
        bad["items"][0]["translation"] += "變更"
        with self.assertRaises(reader.ReaderError): reader.import_batch(self.job, bad)
        self.assertEqual(reader.status(self.job)["translated"], 2)

    def test_incomplete_build_fails_complete_build_is_self_contained(self):
        out = Path(self.temp.name) / "reader.html"
        with self.assertRaises(reader.ReaderError): reader.build(self.job, out)
        reader.import_batch(self.job, self.translated(self.manifest["segments"]))
        reader.build(self.job, out)
        html = out.read_text("utf-8")
        self.assertNotIn("onclick", html)
        self.assertNotIn("alert('BAD')", html)
        self.assertIn("<math", html)
        self.assertIn("data:image/png", html)
        report = reader.verify_output(self.job, out)
        self.assertTrue(report["ok"], report)
        self.assertEqual(report["translated"], len(self.manifest["segments"]))
        self.assertEqual(report["duplicate_ids"], [])

    def test_reader_does_not_assume_which_model_translated(self):
        reader.import_batch(self.job, self.translated(self.manifest["segments"]))
        out = Path(self.temp.name) / "reader.html"
        reader.build(self.job, out)
        soup = reader.BeautifulSoup(out.read_text("utf-8"), "html.parser")
        for selector in (".source-meta", ".endnote"):
            text = soup.select_one(selector).get_text()
            self.assertNotIn("Codex", text)
            self.assertIn("AI 翻譯", text)

    def test_html_in_translation_is_escaped(self):
        b = self.translated(self.manifest["segments"])
        b["items"][0]["translation"] += '<img src=x onerror=BAD()>'
        reader.import_batch(self.job, b)
        out = Path(self.temp.name) / "reader.html"
        reader.build(self.job, out)
        self.assertIn("&lt;img src=x", out.read_text("utf-8"))

    def test_generated_reader_includes_document_scoped_annotation_controls(self):
        reader.import_batch(self.job, self.translated(self.manifest["segments"]))
        out = Path(self.temp.name) / 'reader.html'
        reader.build(self.job, out)
        soup = reader.BeautifulSoup(out.read_text('utf-8'), 'html.parser')
        self.assertEqual(soup.select_one('#reading')['data-document-id'], self.manifest['job_id'])
        for element_id in ('notes-toggle','notes-panel','selection-tools','annotation-note','notes-export-html','notes-import-file'):
            self.assertEqual(len(soup.select('#'+element_id)),1)
        self.assertIn('window.readerAnnotations', soup.find_all('script')[-1].get_text())

    def test_generic_page_excludes_navigation_and_supports_selector(self):
        other = Path(self.temp.name) / "generic"
        m = reader.prepare_html('<title>News</title><nav>Menu</nav><main><h1>News</h1><p>Hello world.</p><ul><li>A point.</li></ul><footer>Footer</footer></main>', 'https://example.org/a', other)
        self.assertEqual([x["source"] for x in m["segments"]], ["News", "Hello world.", "A point."])

    def test_unmarked_prose_cannot_silently_become_a_heading_only_export(self):
        with self.assertRaises(reader.ReaderError):
            reader.prepare_html('<main><h1>Article</h1><div>This is an entire article whose paragraph markup is missing, and it must never silently disappear from a supposedly complete bilingual export.</div></main>', 'https://example.org/divs', Path(self.temp.name) / 'divs')


if __name__ == "__main__":
    unittest.main(verbosity=2)
