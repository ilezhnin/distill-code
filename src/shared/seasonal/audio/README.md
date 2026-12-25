# Completion cues

The sound of a finished turn. Every occasion has at least one file, and its name
begins with the occasion's id in `../calendar.ts`. An occasion with several cues
plays them in turn, one for each finished turn, in the order of the table in
`index.ts`. All are plain WAV files, 48 kHz, 16 bit, stereo. They are not
compressed, because the host reads and scales the samples itself
(`src-tauri/src/commands/notifications.rs`).

Whoever replaces a cue updates its rows below.

## Tunes

The quoted melodies are in the public domain wherever copyright ends 70 years
after the author's death. A cue without an author plays a phrase of its own,
written for Flock.

| Cue | Tune | Author | Players |
| --- | --- | --- | --- |
| `winter-wonderland` | Own phrase | | Two hand chimes |
| `valentines` | "O lieb, so lang du lieben kannst" (Liebestraum no. 3), 1850 | Franz Liszt, died 1886 | Violin, concert harp |
| `saint-patrick` | "The Irish Washerwoman", in print since 1790 | Traditional | Tenor recorder, folk harp, frame drum |
| `sakura` | "Sakura, sakura", in print since 1888 | Traditional, Japan | Dan tranh, hand chimes |
| `spring-festival` | "Spring" from The Four Seasons, 1725 | Antonio Vivaldi, died 1741 | Violins, plucked cellos |
| `summer-solstice` | "Morning Mood" from Peer Gynt, 1875 | Edvard Grieg, died 1907 | Clarinet, vibraphone |
| `tanabata` | Own phrase | | Two flutes, concert harp |
| `perseids` | Own glissando | | Concert harp, bowed vibraphone |
| `harvest` | Own country dance | | Strumstick, cajon |
| `halloween` | Toccata in D minor, BWV 565 | Johann Sebastian Bach, died 1750 | Renaissance organ, wine glasses |
| `flock-lantern-festival` | Own phrase | | Plucked psaltery, concert harp, singing bowl, wine glasses |
| `christmas-and-new-year-silent-night` | "Stille Nacht, heilige Nacht" (Silent Night), 1818 | Franz Xaver Gruber, died 1863 | Music box |
| `christmas-and-new-year-sugar-plum` | "Dance of the Sugar Plum Fairy" from The Nutcracker, 1892 | Pyotr Ilyich Tchaikovsky, died 1893 | Celesta, plucked cellos |
| `lunar-new-year` | Own phrase on the beat of the lion dance | | Dan tranh, giant drum, cymbals, gong |
| `easter` | Rounds, from the highest bell down to the lowest | Traditional | Church bells |
| `april-fools` | "Shave and a haircut, two bits", known since 1899 | Unknown | Bassoon, harpsichord |
| `cosmonautics-day` | "Also sprach Zarathustra", 1896 | Richard Strauss, died 1949 | Trumpet, horn, trombone, timpani |
| `earth-day` | Own tune | | Kalimba, a drop of water |
| `programmers-day` | "Daisy Bell", 1892 | Harry Dacre, died 1922 | FM piano, a computer keyboard |
| `talk-like-a-pirate-day` | "Drunken Sailor", known since 1839 | Traditional | Harmonicas, ship's bell |
| `flock-anniversary` | "Good Morning to All", 1893, today "Happy Birthday to You" | Mildred J. Hill, died 1916, and Patty Hill, died 1946 | Clarinet, trumpet, plucked double bass, two glasses |
| `friday-the-13th` | Funeral March from the piano sonata op. 35, 1837 | Frédéric Chopin, died 1849 | Upright piano |

## Recordings

Every sound comes from a recording that is in the public domain or under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

- [VSCO 2 Community Edition](https://versilian-studios.com/vsco-community/) by
  Versilian Studios, recorded by Sam Gossner and Simon Dalzell: violins,
  cellos, double bass, flute, clarinet, bassoon, trumpet, horn, trombone,
  timpani and giant drum. Versilian Studios asks for this credit, and not to
  sell the samples themselves.
- [Versilian Community Sample Library](https://versilian-studios.com/vcsl/)
  (VCSL) by Versilian Studios: all other instruments, except the single
  recordings below.

| Cue | Recording | Author | License |
| --- | --- | --- | --- |
| `flock-lantern-festival` | [SingingBowl1](https://commons.wikimedia.org/wiki/File:SingingBowl1.ogg) | BambooBeast | Public domain |
| `christmas-and-new-year-silent-night` | [MUSIC BOX C# 1](https://freesound.org/people/folkman/sounds/70179/) | folkman | CC0 1.0 |
| `christmas-and-new-year-silent-night` | [MUSIC BOX F# 2](https://freesound.org/people/folkman/sounds/70187/) | folkman | CC0 1.0 |
| `christmas-and-new-year-silent-night` | [MUSIC BOX B 1](https://freesound.org/people/folkman/sounds/70177/) | folkman | CC0 1.0 |
| `christmas-and-new-year-silent-night` | [MUSIC BOX G 1](https://freesound.org/people/folkman/sounds/70174/) | folkman | CC0 1.0 |
| `christmas-and-new-year-sugar-plum` | [G#4 soft](https://freesound.org/people/stamperadam/sounds/96059/) | stamperadam | CC0 1.0 |
| `christmas-and-new-year-sugar-plum` | [E4 soft](https://freesound.org/people/stamperadam/sounds/96051/) | stamperadam | CC0 1.0 |
| `easter` | [Zajeci zvony kostel 2025](https://commons.wikimedia.org/wiki/File:Zajeci_zvony_kostel_2025.ogg) | Nostrifikator | CC0 1.0 |
| `easter` | [Große-Glocke-nm](https://commons.wikimedia.org/wiki/File:Gro%C3%9Fe-Glocke-nm.flac) | Rockhunt2000 | CC0 1.0 |
| `easter` | [Cloche de l'Eglise de Sainte-Marie-des-Batignolles](https://commons.wikimedia.org/wiki/File:Cloche_de_l%27Eglise_de_Sainte-Marie-des-Batignolles.ogg) | milo | CC0 1.0 |
| `earth-day` | [Water Drip Free](https://freesound.org/people/AardsReal/sounds/842164/) | AardsReal | CC0 1.0 |
| `programmers-day` | [Typing - Model M 1986](https://commons.wikimedia.org/wiki/File:Typing_-_Model_M_1986.ogg) | Raymangold22 | CC0 1.0 |
| `talk-like-a-pirate-day` | [Ship Bell Single Ring](https://freesound.org/people/Sojan/sounds/353233/) | Sojan | CC0 1.0 |
| `flock-anniversary` | [Wine Glass clank 1](https://freesound.org/people/wasserbjorn/sounds/761135/) | wasserbjorn | CC0 1.0 |
