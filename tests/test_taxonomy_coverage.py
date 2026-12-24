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
        # 疑问句、普通注视和安静站立不应自动补成高覆盖反应。
        for key in ("question", "speechless", "peek"):
            self.assertGreater(counts["reaction"][key], 0)
            self.assertLess(counts["reaction"][key], facets["minCount"])
        self.assertEqual(visible["form"], {"animal", "produce", "costume", "object"})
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

    def test_classifier_does_not_recreate_removed_facets(self):
        for field, value in (("related", ["通勤"]), ("keywords", ["制服"]), ("caption", "OK")):
            with self.subTest(field=field):
                self.assertEqual(suggestions(
                    {"title": "水族馆夜班保安", "info": {field: value}}, {"aquarium"}
                ), {})
        for title, collections, field in [
            ("学校奶校徽", {"campus-emblems"}, "scene"),
            ("绷住——by：爱摸鱼的人", set(), "scene"),
            ("塔罗·月亮", {"tarot"}, "scene"),
            ("奶圣诞树虫", {"insect-forms"}, "scene"),
            ("研究逃生路线", {"aquarium"}, "topic"),
        ]:
            with self.subTest(title=title):
                self.assertNotIn(field, suggestions({"title": title}, collections))

    def test_classifier_avoids_known_title_traps(self):
        cases = [
            ("盐湖散步", set(), "topic", "daily"),
            ("洗碗机的工作原理", {"appliances-and-tools"}, "scene", "indoor"),
            ("地铁站票", {"vehicles-and-rides"}, "scene", "indoor"),
            ("湖边长椅", {"furniture-and-home"}, "scene", "outdoor"),
            ("奶蛙开飞船", {"space-frog"}, "topic", "fantasy"),
            ("奶蛙开飞船", {"space-frog"}, "scene", "indoor"),
        ]
        for title, set_ids, field, expected in cases:
            with self.subTest(title=title, field=field):
                entry = {"id": "m-aaaaaaaaaaaaaaaaaaaaaaaa", "title": title}
                self.assertEqual(suggestions(entry, set_ids)[field], [expected])
        entry = {"id": "m-aaaaaaaaaaaaaaaaaaaaaaaa", "title": "奶蛙总统山"}
        self.assertNotIn("form", suggestions(entry, {"frog-fashion"}))


if __name__ == "__main__":
    unittest.main()
