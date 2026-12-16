import collections
import json
import unittest
from pathlib import Path

from scripts.classify_facets import suggestions


ROOT = Path(__file__).resolve().parents[1]


class TaxonomyCoverageTests(unittest.TestCase):
    def test_visible_facets_meet_the_minimum_coverage(self):
        data = ROOT / "data"
        facets = json.loads((data / "catalog" / "facets.json").read_text(encoding="utf-8"))
        self.assertGreaterEqual(facets["minCount"], 25)
        counts = {dimension["id"]: collections.Counter() for dimension in facets["dimensions"]}
        manifest = json.loads((data / "manifest.json").read_text(encoding="utf-8"))
        for role in manifest:
            for subcategory in role["subcategories"]:
                entries = json.loads((data / subcategory["file"]).read_text(encoding="utf-8"))
                for entry in entries:
                    info = entry.get("info") or {}
                    for field in counts:
                        for value in info.get(field, []) or []:
                            counts[field][value] += 1

        visible = {}
        for dimension in facets["dimensions"]:
            field = dimension["id"]
            visible[field] = {
                value["id"] for value in dimension["values"]
                if counts[field][value["id"]] >= facets["minCount"]
            }
            for value in dimension["values"]:
                if value.get("quick"):
                    self.assertGreaterEqual(
                        counts[field][value["id"]], facets["minCount"],
                        f"quick facet {field}={value['id']} is too sparse",
                    )

        self.assertEqual(visible["reaction"], {"laugh"})
        self.assertEqual(visible["form"], {"animal", "costume", "object"})
        self.assertEqual(visible["topic"], {"campus", "art", "food", "fantasy", "animals", "daily"})
        self.assertEqual(visible["scene"], {"indoor", "outdoor", "weather", "holiday", "work", "study"})

    def test_classifier_preserves_existing_manual_facets(self):
        entry = {
            "id": "m-aaaaaaaaaaaaaaaaaaaaaaaa",
            "title": "奶蛙狂笑",
            "info": {"reaction": ["question"], "topic": ["art"]},
        }
        proposed = suggestions(entry, {"laugh-out-loud", "art-gallery"})
        self.assertNotIn("reaction", proposed)
        self.assertNotIn("topic", proposed)


if __name__ == "__main__":
    unittest.main()
