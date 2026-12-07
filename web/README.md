# web: what the browser shows

What this folder is: the dashboard pages. Plain HTML, CSS and JavaScript, no build step.
The back end (`../server/main.py`) serves these files.

| File | What it does |
|---|---|
| `index.html` | Layout of all four pages: System overview, Unitree AS2, S9 HP, ROSMASTER A1, plus the login box |
| `styles.css` | Colours, sizes and page grids (dark theme) |
| `app.js` | Page switching, login, buttons, keyboard drive (W/A/S/D, Q/E, Esc = stop), and drawing the live data |
| `config.js` | Where the back end is. Empty `apiBase` means "the same server that served the page" |

To see a change: edit, test on your PC with `run.ps1`, then git push. The live site updates
within 2 minutes; press Ctrl+F5 in the browser.
