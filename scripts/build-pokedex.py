"""Regenerate the offline index from PokéAPI's public data tables."""
import csv
import json
from pathlib import Path
from urllib.request import urlopen

root = Path(__file__).resolve().parents[1]
source = "https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/"


def rows(table):
    with urlopen(source + table + ".csv", timeout=30) as response:
        return list(csv.DictReader(response.read().decode().splitlines()))


species = {s["id"]: s for s in rows("pokemon_species")}
index = []
for p in rows("pokemon"):
    s = species[p["species_id"]]
    index.append([int(p["id"]), p["identifier"], int(s["evolution_chain_id"]),
                  s["identifier"] if p["is_default"] == "1" else ""])
assert len({row[3] for row in index if row[3]}) == len(species)
(root / "pi/hud/pokedex.json").write_text("[\n" + ",\n".join(map(json.dumps, index)) + "\n]\n")
