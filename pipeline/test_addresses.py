"""Run with: python3 -m unittest discover pipeline"""

import unittest

from addresses import join_numbers, write_address


def unit(street, number, letter=None):
    return {"openbare_ruimte_naam": street, "huisnummer": number, "huisletter": letter}


class Addresses(unittest.TestCase):
    def test_numbers_become_ranges(self):
        self.assertEqual(join_numbers({87}), ["87"])
        self.assertEqual(join_numbers({87, 89, 91}), ["87–91"])
        self.assertEqual(join_numbers({1, 2, 3, 4}), ["1–4"])
        self.assertEqual(join_numbers({3, 4}), ["3", "4"])
        self.assertEqual(join_numbers({2, 4, 9, 20}), ["2–4", "9", "20"])

    def test_a_lone_letter_stays_and_floor_letters_go(self):
        self.assertEqual(write_address([unit("Egelantiersgracht", 12, "A")]), "Egelantiersgracht 12A")
        floors = [unit("Egelantiersgracht", 12, letter) for letter in "ABC"]
        self.assertEqual(write_address(floors), "Egelantiersgracht 12")

    def test_a_corner_has_two_streets_busiest_first(self):
        units = [unit("Akoleienstraat", 1), unit("Rozengracht", 8), unit("Rozengracht", 10)]
        self.assertEqual(write_address(units), "Rozengracht 8–10 and Akoleienstraat 1")

    def test_a_large_block_is_cut_short(self):
        units = [unit(street, n) for street in ("A", "B", "C") for n in (1, 5, 9, 13)]
        self.assertEqual(write_address(units), "A 1, 5, 9 and more, B 1, 5, 9 and more and other streets")


if __name__ == "__main__":
    unittest.main()
