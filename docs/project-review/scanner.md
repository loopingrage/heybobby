# Voice and the card scanner

The Pi uses the desktop PipeWire mixer for default chimes and speech so Chromium can play through the same output. A named PortAudio override still uses the specified device. The microphone starts recording commands immediately after the chime. Diagnostics record duration and whether transcription returned text. QA has its own silent sink.

## How a scan works

1. Deepgram Flux receives up to 20 public species names from favorites, the current evolution family and a few defaults while the scanner is visible. Only a final turn can trigger a lookup. Private shortcuts stay in the browser.
2. The assistant routes explicit scan commands and visible numbered choices directly to the card. It also handles words joined to “scan”. Other questions still use the existing assistant.
3. The card looks up IDs, names, forms, explicit local shortcuts and common sound-alikes. A conservative edit-distance and phonetic ranking offers up to three choices. Only unambiguous close guesses auto-open. The scanner requests PokéAPI metadata for a resolved name and skips general image search. Artwork and live stats still need a connection.
4. A choice is temporary. Saving a shortcut is explicit. The latest 100 shortcuts and 24 favorites live in this browser’s app storage. Clearing browser data clears them. The matching algorithm never overwrites an exact canonical name.

## Updating and testing

- Run `python3 scripts/build-pokedex.py` to regenerate the index from [PokéAPI data](https://github.com/PokeAPI/pokeapi/tree/master/data/v2/csv). Each row contains Pokémon ID, lookup slug, evolution chain ID and species name for default forms. Review changes before deployment.
- Run the [synthetic speech replay](streaming.md) to check public name hints. No separate vocabulary upload is needed.
- Run `npm test` and `npm run test:ui`. With the Pi dependencies, run `PYTHONPATH=pi python3 -m unittest discover -s tests`. Use full code upload for Python changes.
- The deletion benchmark removes the fourth character of each species name of at least six characters. It checks matching and choice coverage. Synthetic speech fixtures informed the aliases, so they cannot measure accuracy on new voices. For a family test, pick ten unfamiliar names, tally first tries, choices and misses, and compare again after teaching. No recordings needed.
