# GROUNDWORK: Excavator Operator Simulator

A realistic excavator simulator that runs in the browser on PC and on phones. You sit in the operator's seat on a large, randomly generated building site and work. There are no levels and no end: you dig, trench, grade, break rock, sort, lift and load lorries for as long as you like.

![In the cab of a 22-tonne excavator](docs/cab.jpg)

| | |
|---|---|
| ![Loading a tipper in the quarry](docs/quarry.jpg) | ![Breaking a concrete slab in the city](docs/breaker.jpg) |
| ![Night work in the rain with the work lights on](docs/night.jpg) | ![The cab at night, with the machine monitor](docs/nightcab.jpg) |

## What's in it

**In the seat**
- The camera sits at the operator's eye and turns with the cab. It looks up and down to follow the attachment, the way an operator does. You can still look around freely with the mouse, the right stick or a touch drag.
- Real lever controls. The two joysticks work like the two excavator levers, in either the ISO (European) or SAE (North American) pattern. The triggers are the track pedals: each trigger drives its own track.
- Inside the cab there are moving joysticks and travel levers, a working machine monitor (clock, fuel, oil temperature, engine speed, hydraulic load, status lamps), mirrors, a beacon and work lights.
- An operator sits in the cab with their hands on the levers or the wheel: you see them from outside, and your own hands, lap and boots when you look down from the seat.
- Chase and orbit cameras for when you want to see the whole machine.

**Machines**
- Eleven excavators:

  | Machine | Weight | Notes |
  |---|---|---|
  | Micro | 1 t | Canopy, rubber tracks, fits through a garden gate |
  | Mini | 1.8 t | Zero tail swing, offset boom |
  | Mini | 3 t | Zero tail swing, offset boom, takes a tiltrotator |
  | Compact | 5.5 t | |
  | Midi | 8.5 t | |
  | Short radius | 14 t | Zero tail swing, blade |
  | Standard | 22 t | |
  | Long reach | 24 t | 16 m reach |
  | Heavy | 36 t | |
  | Heavy | 50 t | |
  | Mass excavator | 75 t | |

- Set each machine up the way you want it (**Machine** tab, or **Change machine** in the pause menu):
  - short, standard or long stick: the short one breaks out harder, the long one reaches further;
  - standard, wide (low ground pressure) or rubber-padded track shoes;
  - a dozer blade on the standard and heavy machines.

- Each machine has its own hydraulics, speeds and lift capacity. They are built from detailed, properly shaped parts: banana booms, linkages with working hydraulic rams, track rollers and idlers, a counterweight and a full cab.
- Sixteen more machines, each driven from its own cab:

  | Group | Machines |
  |---|---|
  | Loaders | Skid steer 3.9 t, compact track loader 5 t, compact wheel loader 5.5 t, wheel loader 19 t (Z-bar), mining loader 195 t |
  | Dozers, graders & rollers | Dozer 21 t with a three-shank ripper, mining dozer 105 t, motor grader 18 t, soil roller 12 t |
  | Haulers | Front-tip site dumper 6 t, articulated dumper 30 t, mining haul truck 230 t |
  | Lifting | Telehandler 4 t / 17 m, forklift 3 t, all-terrain crane 60 t, tower crane 8 t / 50 m |

  - Loaders fill their buckets from the ground and the piles, carry and load the tipper lorries; most also take pallet forks.
  - Dozer and grader blades cut, push and spread the ground; the ripper tears up hard ground behind the dozer.
  - Dump bodies are filled (load them with a loader or excavator, or press A for the site loader) and tip their load out where you want it.
  - The roller compacts and flattens fill, with the vibration on.
  - The mobile crane sets its outriggers (D-pad ↓) before it lifts; the cranes hook the nearest load with A and set it down with B. Both have a load moment indicator: overload a crane and it tips.
  - Wheeled machines: left stick steers, RT drives forwards, LT backwards, LB / RB pick the low or high speed range. Tracked and skid-steer machines: left stick or the pedals drive each side. The right stick works the implement.
- Seven paint schemes.

**Attachments**
- The full set:
  - digging, high-capacity, trenching, grading, rock and riddle buckets;
  - rock breaker;
  - concrete crusher: close the jaws on a slab, rock or a concrete block and keep closing until it breaks;
  - drum cutter: hold fire and press the spinning heads into rock, concrete or ground to mill it away;
  - forestry mulcher: A starts the rotor, B stops it. Lower it onto a standing tree, a stump or a log and it chews it to chips;
  - pallet forks;
  - sorting grapple;
  - grapple saw (a log grapple with a chainsaw beside the jaws);
  - earth auger;
  - ripper tooth and root rake;
  - compaction plate and compaction wheel (roll the wheel along a trench to firm the backfill);
  - lifting magnet;
  - vacuum lifter: A switches the pump on and lifts pipes, steel plates and beams, manhole rings, concrete blocks, barriers and drums off their top face; B lets go;
  - lifting hook: A hooks the nearest load on its chain, or lets it go; B lets it go.
- Sizes to suit each machine.
- Tiltrotator (tilt ±40°, endless rotation) on the 3 t mini and the compact to heavy machines. It combines with every attachment, for example pallet forks on a tiltrotator.
- Hydraulic thumb for pinching rocks, logs and pipes.
- **Physical quick coupler.** Hold the coupler button to unhook the fitted tool and set it down on the ground. To pick a tool up, line the bare coupler up on its pins, then hold the button again. Every site has spare attachments on sleepers near the start. The pause menu also has an instant tool change.

**The ground**
- A deformable, layered terrain over the whole site, at 20 cm resolution. Topsoil, clay, sand and gravel sit over bedrock that has to be broken before it can be dug.
- Loose spoil slumps to its natural angle. Sand runs, wet ground sags, and holes near water flood.
- Small stones and pebbles, grass tufts that get pressed flat, and track marks.
- What you dig piles up in the bucket and pours out where you dump it:
  - as the bucket drags through the cut, soil rolls in over the teeth, and clods drop off the sides when it breaks out;
  - open the bucket and the soil runs over the lip like water over a weir. Crack it open and a thin stream trickles out; roll it right out and the whole load comes down as a curtain that breaks into streaks and lumps before it lands;
  - the stream builds a cone where it lands and kicks up dust. Sand runs, clay comes away in lumps, rubble falls as stones, and a tilted bucket pours from its low corner;
  - lift with the bucket only half curled, or swing too hard, and some of the load goes over the back or the side;
  - a lorry body catches the stream and the load builds up in it.
- Water:
  - pour into a pond, the sea or a flooded hole and the soil splashes in, throwing up spray and dirty white water, then sinks and stirs up a muddy cloud that spreads, drifts and settles over a minute or so;
  - drop the bucket in and it splashes; lift it out and the water streams off the lip, then drips;
  - the frozen tarn won't carry anything heavy. A bucketful dropped on it, the bucket or the tracks break through, chips of ice fly and the broken floes float in the hole.

**Physics**
- The machine has weight:
  - the main spools follow the levers a beat behind, and the arm only speeds up and slows down as fast as the cylinders can move its mass. A full bucket out at full reach is slow to get going and carries on a little when you let go;
  - whatever the arm and the house do pushes back on the undercarriage. Stop a loaded boom hard and the whole machine nods on its tracks, lift fast and it squats, swing a loaded bucket round and it leans away;
  - the arm flexes on its oil: stop it sharply and it nods on past and springs back, stop a swing and it wobbles back, drive over a bump and it bobs;
  - in the cab your head sways a little as the machine starts, stops, rocks and bumps (**Settings → Graphics → Head movement in the cab** turns it down or off);
  - load the engine suddenly and it lugs down before the governor catches up, and the stack puffs dark smoke until the turbo spools up;
  - the bucket landing on firm ground gives a dull thump you hear and feel through the controller.
- Collisions between every part of the machine (house, tracks, boom, stick, tool) and the ground, buildings, cabins, fences and loose objects.
- Real loads on the machine:
  - press down hard enough and the tracks lift off the ground;
  - the counterweight balances the arm the way it does on a real machine, so each one lifts about what its lift chart says before it starts to tip (for example around 6 t at 6 m out to the side on the 21 t machine). Over the side it tips sooner than over the front, and on a slope sooner still;
  - near the limit the cab monitor beeps and the HUD shows **⚠ OVERLOAD** while the load hangs free. Set it down, bring it in closer, or turn over the tracks;
  - lift too much and it tips. If it goes right over, a recovery crane sets it back on its tracks on level ground nearby (pause menu → **Recover machine**, which also gets you out of a hole you can't climb out of);
  - use the arm as a lever, pushing the bucket down to raise the front of the tracks. The boom drops quickly through the air on its own weight, but pushing against the ground it only has the pump's oil, so the machine comes up slowly and heavily. Push too hard and too far and it will stand on its counterweight.
- A working dozer blade on the mini, compact and midi:
  - standing still, press it down and it lifts the front of the machine, like a foot;
  - set it level with the tracks and drive, and it shaves off bumps and pushes loose spoil ahead of it;
  - lower it while driving and it cuts down to where you set it, until the tracks spin. Lift it a touch to get going again;
  - when the tracks drop into a dip, the blade drops with them and cuts, just as it does on a real machine.
- Rigid-body objects you can push, lift, grab and stack: pallets of blocks and bricks, pipes, logs, boulders, cones, barriers and drums.
  - Lay a pipe in a trench and backfill it, and it stays where you laid it, buried. Soil heaped on anything lying still buries it the same way. Dig down to it and the bucket catches it and drags it free.
  - Things in the water float at their own waterline and settle after a bob or two. Light ones float high, a full drum floats low, and a steel pipe or beam sinks.
- Trees can be pushed over:
  - push on the trunk with the bucket or the arm; it creaks, leans, and the roots give way bit by bit;
  - a small machine can't shift a big tree, but digging round the root plate weakens it until it falls on its own;
  - the tree comes down with its root plate, leaves a pit, and lies as an object you can push, lift and grab.
- Trees can be cut with the grapple saw:
  - turn the head so the jaws close round a standing trunk, then keep closing: the saw swings through below the jaws, the jaws keep the top, and you lay it down where you want it;
  - cut without holding it and the top goes over on its own;
  - the stump stays rooted. Dig round it and push it out like a tree;
  - grip a felled tree, or one of the logs already on site, and cut it into lengths. They roll, stack, and go away on a tipper;
  - trunks thicker than the saw can take are refused.

**People on site**
- A banksman waits at the gate, walks each tipper in, waves it back and stops it beside your machine. Labourers shovel up spill, lean on the shovel, chat and watch; an engineer checks the pegs on a tablet.
- They keep outside your swing and out of the lorries' way, walk clear when you come closer and run when you come fast. Sound the horn and the nearest one waves.

**The sites**
- Eleven maps, each generated from a seed, so every site is different:

  | Map | What's there |
  |---|---|
  | Countryside farm | Pond, soft topsoil over clay |
  | City centre lot | Old slab to break, buried services, a frame going up, a parked mobile crane, traffic round the block |
  | Granite quarry | Benches and a spiral haul road, boulders, crusher |
  | Logging forest | Creek with a culvert, stumps and logs |
  | Desert pipeline | Running sand over sandstone |
  | Frozen highlands | Frost-hard crust, frozen tarn |
  | Harbour coast | Beach and dunes that flood when you dig near the sea |
  | Irish countryside | Drumlins, peat over boulder clay over limestone, a lough, drystone walls and hedgerows, a walled boreen, a farmyard with a hay shed and silage pit, a thatched cottage, cattle and sheep |
  | Swedish lakeside town | Granite whalebacks under thin till, a lake with a boathouse and jetty, falu-red houses along a main road with real traffic, a barn and roundpole fences, a church across the water |
  | Pilbara iron ore mine | An open pit of benches with a haul ramp, a blasted muckpile, laterite and banded iron, haul trucks parked on the go-line, lighting plants, termite mounds and spinifex |
  | Demolition yard | Five buildings to knock down behind the hoarding, and a row of skips to sort the waste into |

- **Demolition.** The demolition yard has five real buildings on it, built the way they are in life, so every layer comes off on its own:
  - Irish cavity-wall houses in brick or render, a Swedish timber house, a block garage, a concrete-frame office with curtain walling, and a steel portal shed;
  - inside the walls: studs, sole and head plates, insulation batts, plasterboard, cable runs, sockets, switches and pipes; outside them: render, brick, cladding, battens, membranes and windows;
  - floors on joists or concrete slabs, staircases, fireplaces and chimneys, kitchens, boilers and radiators, ceilings with loft insulation, and roofs of rafters, felt, battens and tiles;
  - push, pull, break, crush or tear it down. Skins strip off first (render, cladding, glass, plasterboard), then the structure breaks. Anything left without support falls, and the building collapses bit by bit, with dust, rubble and rebar;
  - the grapple tears pieces out and carries them, the crusher bites through concrete, and the breaker smashes it up;
  - sort the waste into the right skip (inert, timber, metal, gypsum, mixed). A full skip is swapped for an empty one, and once a plot is cleared a new building goes up there.
- **Site jobs.** The foreman offers one job at a time, matched to the machine you're in and the site: dig out so many cubic metres, tip spoil, load a few tippers, fell some trees, knock down one of the yard's buildings, sort tonnes of waste into the skips, or dig a trench or cut a pad to the level the engineer has pegged out. A pegged-out job is sprayed on the ground in marking paint with a wooden peg at each corner, and the job card turns into a machine-control readout: the bucket tip's height against the level (▼ to grade, ● on grade, ▲ too deep), with the share of the floor that's on grade. Once a trench is dug the drain goes in and the next job is to backfill it, level with the ground round it. The lifting machines get deliveries: a forklift, a telehandler, either crane, or an excavator on pallet forks, a hook, a grapple, a magnet or a vacuum lifter is asked to bring a few loads it can carry into a sprayed bay, and each one counts once it's set down at rest (for forks, with the tines drawn back out). The roller is given a pad to roll: every part of it gone over twice with the vibration on. A card on the HUD shows the job, how far along it is and what it pays; it pays into the site account when it's done (with a chime), and the next job follows. They're never required: **Settings → Gameplay → Site jobs** turns them off.
- **Operator rank.** Every job's pay, on every site, counts towards your career: Trainee, Groundworker, Plant operator, Skilled operator, Lead operator, Site foreman, Contractor and Earthmoving legend. The main menu and the pause menu show your rank, what you've earned and how far it is to the next one, and a promotion gets its own fanfare. Nothing is locked behind it.
- Trees by region: Norway spruce, oak, birch, Scots pine and ghost gums, each with its own shape and bark, all of them can be pushed over.
- Cars on the Swedish road and round the city block keep their distance, and stop for the machine and the lorries.

- Tipper lorries come in on graded haul roads, wait to be loaded and drive off with what you put in them. Call one in, or send it off, whenever you like.
- The machine burns diesel. Every site has a fuel bowser or tank (⛽ on the site map): park beside it and the tank fills. Run it dry and the engine dies; call the bowser out from the pause menu and it cranks back into life.
- Time of day and weather: sunrise to night, overcast and rain. The work lights light the site at night, and the tippers come in with their headlights on.
- Rain soaks the ground: it darkens and shines, puddles gather in ruts, scrapes and the bottom of the dig, the tracks lose grip and flick up mud, and clay sticks in the bucket. It dries out again once the rain stops.
- Rain (or snow on the highlands) gathers on the cab glass, and the wiper sweeps the windscreen: back to back in heavy rain, every few seconds in light rain. The cab has a roof window too, for watching the bucket when it's up high.
- A site map, a cut/fill view, a grade readout with an adjustable zero, and an inclinometer. The inclinometer reads like the bubble level on the dash: its bubble runs to the high side, whichever way the cab faces.

**Everything else**
- Engine, hydraulic, track, breaker, travel alarm and coupler sounds, all synthesised in the browser.
- Save and continue: changes to the ground and the position of every object are kept.
- Settings for:
  - lever pattern, dead zone, expo and sensitivity;
  - graphics quality, shadows, field of view and render scale;
  - touch control size and opacity;
  - audio levels;
  - fuel use (off, normal, or real diesel use) and whether tipper lorries come on their own, only when called, or not at all.
- Installs as a fullscreen landscape app on phones, and plays offline once it has loaded.
- Light on hardware: simple shaders with detailed shapes and textures, instanced scenery and streamed terrain.

## Controls

### Xbox (or any standard) controller

| Input | ISO pattern | SAE pattern |
|---|---|---|
| Left stick ↕ | Stick out / in | Boom down / up |
| Left stick ↔ | Swing | Swing |
| Right stick ↕ | Boom down / up | Stick out / in |
| Right stick ↔ | Bucket curl / dump | Bucket curl / dump |

| Button | Action |
|---|---|
| LT / RT | Left / right track forward (pedals) |
| LB / RB | Reverse the left / right track |
| D-pad ↑ ↓ | Dozer blade |
| D-pad ← → | Tiltrotator tilt, or boom offset on machines without one |
| X / Y | Rotate the tiltrotator or grapple |
| A / B | Auxiliary: close or fire / open (thumb, grapple, crusher, breaker, drum cutter, auger, magnet, vacuum lifter, compactor). With the grapple saw, keep closing on a trunk to saw it. Mulcher: A starts the rotor, B stops it. Hook: A hooks on or lets go |
| R3 (hold) | Quick coupler: set the tool down or pick one up |
| L3 | Horn. Press twice to call or send off the tipper |
| View | Change camera. Hold to switch the work lights |
| Menu | Pause |

### Keyboard and mouse

| Key | Action |
|---|---|
| W A S D | Left joystick |
| I J K L or arrow keys | Right joystick |
| Q / Z | Left track forward / back |
| E / C | Right track forward / back |
| T / B | Both tracks forward / back |
| R / F | Blade up / down |
| U / O · , / . | Tiltrotator rotate · tilt |
| [ / ] | Boom offset |
| Space / N | Auxiliary close or fire / open |
| X (hold) | Quick coupler |
| Shift | Fine control |
| Tab or V | Camera |
| Right mouse | Look around |
| H · 7 | Horn · call or send off the tipper |
| 1 2 3 4 | Work lights · beacon · travel speed · auto-idle |
| 5 / G | Grade readout / set grade zero here |
| M | Site map |
| F1 | Hide the key hints |
| Esc | Pause |

### Touch

| Control | Action |
|---|---|
| Two virtual joysticks | The levers |
| Two pedals | The tracks |
| Side buttons | Blade, tilt, rotate, auxiliary |
| Top bar | Coupler (hold), tipper, horn, site map, camera, pause |
| Drag on the view | Look around |
| HUD icons (💡 🐢 A) | Tap to toggle |

Turn the phone sideways.

## Running it locally

There is no build step. Serve the folder with any static web server, for example:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. Opening `index.html` straight from disk won't work, because browsers block ES modules on `file://`.

## Publishing on GitHub Pages

1. Make the repository public: **Settings → General → Danger Zone → Change visibility**. Pages on private repositories needs a paid plan.
2. Go to **Settings → Pages → Build and deployment**, set **Source** to *Deploy from a branch*, then pick branch **main** and folder **/ (root)**, and save.
3. After a minute the game is live at `https://<your-user>.github.io/excavator-operator-simulator/`.

The `.nojekyll` file is already in place, so Pages serves the files as they are.

## How it's built

- Plain JavaScript modules, [three.js](https://threejs.org) r187 for rendering and [Rapier](https://rapier.rs) 0.19 for rigid bodies. Both are vendored in `js/lib`, so nothing is fetched from elsewhere.
- Every model, texture, sound and map is generated in code. There are no asset files apart from the icons.
- The machine is simulated with its own multibody model: track contact springs, swing, joint loads, hydraulic flow sharing and relief, and probe contacts on every part. Loose objects live in Rapier.

```
js/core      input (keyboard, gamepad, touch), settings, saves, RNG
js/game      game loop and cameras
js/machine   specs, models, linkage, hydraulics and physics, attachments, lamps
js/world     terrain, maps, scenery, props, statics, physics bridge, water, lorries, tool yard
js/gfx       sky, rain, particles, falling soil, splashes and ice, procedural textures and geometry
js/ui        menus, HUD, touch controls, site map
js/audio     synthesised sound
```
