# Shazbots – Projekt-Eckdaten

Arbeitstitel **Shazbots**: 3D-Mech-Arena-Shooter, Third-Person (Kamera hinter dem Roboter).
Mechaniken grob angelehnt an War Robots, aber **komplett eigene Namen, Designs und Grafiken** – nichts von War Robots übernehmen (keine Namen, Icons, Grafiken, Modelle). Später Multiplayer, zuerst gegen Bots.

Kommunikation mit dem Nutzer auf Deutsch. UI-Texte im Spiel auf Deutsch, Code und Kommentare auf Englisch.

## Zielplattformen
- Browser auf dem Handy (Querformat, Referenzgerät Samsung Galaxy S25 Ultra) und Windows.
- **Immer Vollbild, kein Vollbild-Button** (Vollbild wird bei der ersten Nutzereingabe automatisch angefordert, Querformat wird gesperrt wo möglich).

## Technik
- Three.js (per Import-Map vom CDN), reines HTML/JS als ES-Module, **kein Build-Prozess**.
- Git-Repo + GitHub Pages: jeder Stand auf `main` ist direkt am Handy testbar.
- Renderauflösung begrenzt: Pixel-Ratio-Cap mit Qualitätsstufen (Niedrig/Mittel/Hoch/Ultra), FPS-Anzeige im HUD.
- Lokaler Testserver: `powershell -ExecutionPolicy Bypass -File tools/serve.ps1` → http://localhost:8080 (kein Node/Python auf dem Rechner).
- Versionsstempel in `js/version.js` bei jedem Release aktualisieren (steht in der FPS-Anzeige). GitHub Pages cached Dateien 10 min (`max-age=600`).

## Steuerung
**Handy:**
- Links: analoger Stick (schwebend) zum Laufen.
- Rechts: Feuer-Buttons. Gedrückt halten = feuern, beim Halten wischen = Blickrichtung/Zielen drehen.
- Wischen auf freier Fläche rechts dreht ebenfalls die Kamera.
- Fadenkreuz in der Bildschirmmitte, **kein Ziellaser**.
- Layout-Vorbild: Anordnung der War-Robots-Steuerung (Screenshot vom Nutzer) – nur die Anordnung, keine Icons/Grafiken nachbauen.

**Windows:** Maus + Tastatur (WASD, Maus zielt per Pointer-Lock, LMB/RMB = Waffengruppe 1/2, Esc = Menü).

## Größenverhältnis
Roboter sind keine Riesen: Richtwert **8–12 m** (anpassbar über `CONFIG.mechHeight` in `js/config.js`). Deckung entsteht aus „normalen“ Objekten: Häuser, Häuserblocks, Hochhäuser, Brücken, Industrieanlagen, Felsen usw.

## Maps
Mögliche Settings: Stadt, Mond, Raumstation, Wald, Canyon, Wüste – nicht zwingend düster, gern Tageslicht.
Start: **eine** Stadt-Map mit mehreren Eroberungspunkten (Capture Points) und genug Deckung.

## Kampfablauf
- Spieler hat bis zu 5 Roboter + 1 Titan.
- Vor dem Kampf und nach jeder Zerstörung wählt man aus den noch verfügbaren Robotern den nächsten.
- Selbstzerstörung möglich.
- Titan wird später im Kampf verfügbar (Ladung durch verursachten Schaden + Zeit).

## Architektur (wichtig)
- **Bots benutzen exakt dieselbe Eingabeschnittstelle wie der Spieler**: ein `Command` pro Tick (Bewegung, Zielrichtung yaw/pitch, Feuer pro Waffengruppe, Selbstzerstörungs-Impuls). Die KI erzeugt nur Commands – später können Netzwerkspieler an derselben Stelle einsteigen.
- Simulation (`js/game/`) ist vom Rendering (`js/render/`) getrennt und läuft mit festem Tick (60 Hz). Die Simulation kennt keine Three.js-Szene; sie meldet Ereignisse (`game.on(...)`), die View und HUD abonnieren.
- Spieler-Spawns laufen über `game.requestSpawn(pilot, slot)` – egal ob UI, Bot oder später Netzwerk.
- Map-Layout wird deterministisch aus einem Seed erzeugt (punktsymmetrisch für faire Teams).

## Bewusst noch NICHT
Waffen, Schadensarten und Hangar entwirft der Nutzer selbst. Später: Hangar als grafischer Drag-and-drop-Screen (Waffen-Grafiken auf das Roboterbild ziehen). Bis dahin: ein Roboter-Typ + eine Platzhalterwaffe (und ein Platzhalter-Titan).

## Struktur
- `index.html`, `css/style.css`
- `js/config.js` – zentrale Stellschrauben (Mech-Größe, Teamgröße, Punktelimit …)
- `js/core/` – RNG, Kollision
- `js/input/` – Command, Eingabegeräte (Touch, Maus/Tastatur), PlayerController
- `js/ai/` – Navigationsgitter (A*), BotController
- `js/game/` – Simulation: Game, Mech, Waffen, Map-Layout
- `js/render/` – View, Mech-Modelle, Map-Grafik, Effekte
- `js/ui/` – HUD, Bildschirme (Roboterwahl, Menü, Ende), Vollbild
