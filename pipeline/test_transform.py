"""Run with: python3 -m unittest discover pipeline"""

import unittest

from transform import clean_year, height_above_ground, is_standing, to_properties

BAG = {
    "identificatie": "0363100012168756",
    "bouwjaar": 1750,
    "status": "Pand in gebruik",
    "gebruiksdoel": "woonfunctie,overige gebruiksfunctie",
}
SHAPE = {
    "b3_h_dak_70p": 13.071,
    "b3_h_maaiveld": 0.763,
    "b3_bouwlagen": 4,
    "b3_dak_type": "slanted",
}


class Transform(unittest.TestCase):
    def test_gives_the_example_from_the_shared_format(self):
        self.assertEqual(
            to_properties(BAG, SHAPE, 2026),
            {
                "id": "0363100012168756",
                "year": 1750,
                "yearKnown": True,
                "height": 12.31,
                "heightEstimated": False,
                "floors": 4,
                "roof": "slanted",
                "use": ["overige gebruiksfunctie", "woonfunctie"],
            },
        )

    def test_stand_in_years_are_unknown(self):
        for year in (None, 1005, 1199, 2027, 9999):
            self.assertIsNone(clean_year(year, 2026), year)
        for year in (1200, 2026):
            self.assertEqual(clean_year(year, 2026), year)

    def test_missing_3dbag_record_falls_back(self):
        properties = to_properties({**BAG, "gebruiksdoel": None}, None, 2026)
        self.assertEqual((properties["height"], properties["heightEstimated"]), (9, True))
        self.assertIsNone(properties["floors"])
        self.assertIsNone(properties["roof"])
        self.assertEqual(properties["use"], [])

    def test_unusable_heights(self):
        for change in ({"b3_h_dak_70p": None}, {"b3_h_maaiveld": None}, {"b3_h_dak_70p": 0.9}):
            self.assertIsNone(height_above_ground({**SHAPE, **change}))

    def test_unknown_roof_is_left_empty(self):
        self.assertIsNone(to_properties(BAG, {**SHAPE, "b3_dak_type": "unknown"}, 2026)["roof"])

    def test_only_standing_buildings_count(self):
        self.assertTrue(is_standing({"status": "Verbouwing pand"}))
        self.assertFalse(is_standing({"status": "Pand gesloopt"}))
        self.assertFalse(is_standing({"status": "Bouw gestart"}))


if __name__ == "__main__":
    unittest.main()
