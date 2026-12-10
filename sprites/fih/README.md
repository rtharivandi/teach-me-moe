# FIH mode's fish suit

Turned on in Settings → 🐟 FIH mode. While it is on, Net-san appears as this suit on every page
(her round picture in chat stays her own):

- `fih_open.png`: while she talks
- `fih_closed.png`: the rest of the time
- `fih_puton_1.png` .. `fih_puton_4.png` (optional): the animatic frames played when she puts the suit on

To change the suit, replace these two pictures (PNG, WebP or JPEG, any shape, ideally with a
transparent background; one picture alone is used for both). A picture wider than it is tall is
stood up on its tail, so draw a lying fish facing right; an upright one is used as it is. Then run:

    python3 scripts/build_sprites.py

and reload the page.
