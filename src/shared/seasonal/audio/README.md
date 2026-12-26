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
| `valentines` | "Plaisir d'amour", 1784 | Jean-Paul-Égide Martini, died 1816 | Music box |
| `saint-patrick` | "Londonderry Air", in print since 1855 | Traditional, Ireland | Vibraphone, plucked cellos |
| `sakura` | "Sakura, sakura", in print since 1888 | Traditional, Japan | Music box, plucked cellos |
| `spring-festival` | Own phrase | | Hand bells |
| `summer-solstice` | Own phrase | | Hand chimes |
| `tanabata` | "Edo komoriuta" (Edo Lullaby), from the Edo period | Traditional, Japan | Music box, plucked cellos |
| `perseids` | Nocturne in E flat major, op. 9 no. 2, 1832 | Frédéric Chopin, died 1849 | Music box, plucked cellos |
| `harvest` | "Autumn" from The Four Seasons, 1725 | Antonio Vivaldi, died 1741 | Hand chimes |
| `halloween` | "In the Hall of the Mountain King" from Peer Gynt, 1875 | Edvard Grieg, died 1907 | Celesta, plucked cellos |
| `flock-lantern-festival` | "Clair de lune" from the Suite bergamasque, 1905 | Claude Debussy, died 1918 | Vibraphone |
| `christmas-and-new-year-silent-night` | "Stille Nacht, heilige Nacht" (Silent Night), 1818 | Franz Xaver Gruber, died 1863 | Music box |
| `christmas-and-new-year-sugar-plum` | "Dance of the Sugar Plum Fairy" from The Nutcracker, 1892 | Pyotr Ilyich Tchaikovsky, died 1893 | Celesta, plucked cellos |
| `lunar-new-year` | Own phrase | | Hand chimes |
| `easter` | "Spring Song" (Song without Words op. 62 no. 6), 1844 | Felix Mendelssohn, died 1847 | Music box, plucked cellos |
| `april-fools` | "Pop! Goes the Weasel", in print since 1853 | Traditional, England | Music box, plucked cellos |
| `cosmonautics-day` | "Also sprach Zarathustra", 1896 | Richard Strauss, died 1949 | Hand chimes |
| `earth-day` | Pastoral Symphony (no. 6), 1808 | Ludwig van Beethoven, died 1827 | Celesta, plucked cellos |
| `programmers-day` | "Daisy Bell", 1892 | Harry Dacre, died 1922 | FM piano, a computer keyboard |
| `talk-like-a-pirate-day` | "Drunken Sailor", known since 1839 | Traditional | Harmonicas, ship's bell |
| `flock-anniversary` | "Good Morning to All", 1893, today "Happy Birthday to You" | Mildred J. Hill, died 1916, and Patty Hill, died 1946 | Music box, plucked cellos |
| `friday-the-13th` | "The Sorcerer's Apprentice", 1897 | Paul Dukas, died 1935 | Celesta, plucked cellos |

## Recordings

Every sound comes from a recording that is in the public domain or under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

- [VSCO 2 Community Edition](https://versilian-studios.com/vsco-community/) by
  Versilian Studios, recorded by Sam Gossner and Simon Dalzell: the plucked
  cellos. Versilian Studios asks for this credit, and not to sell the samples
  themselves.
- [Versilian Community Sample Library](https://versilian-studios.com/vcsl/)
  (VCSL) by Versilian Studios: all other instruments, except the single
  recordings below.

| Cue | Recording | Author | License |
| --- | --- | --- | --- |
| `valentines` | [MUSIC BOX F# 1](https://freesound.org/people/folkman/sounds/70173/) | folkman | CC0 1.0 |
| `valentines` | [MUSIC BOX C# 1](https://freesound.org/people/folkman/sounds/70179/) | folkman | CC0 1.0 |
| `valentines` | [MUSIC BOX F# 2](https://freesound.org/people/folkman/sounds/70187/) | folkman | CC0 1.0 |
| `sakura` | [MUSIC BOX C# 1](https://freesound.org/people/folkman/sounds/70179/) | folkman | CC0 1.0 |
| `sakura` | [MUSIC BOX G 2](https://freesound.org/people/folkman/sounds/70188/) | folkman | CC0 1.0 |
| `sakura` | [MUSIC BOX F# 2](https://freesound.org/people/folkman/sounds/70187/) | folkman | CC0 1.0 |
| `tanabata` | [MUSIC BOX C# 1](https://freesound.org/people/folkman/sounds/70179/) | folkman | CC0 1.0 |
| `tanabata` | [MUSIC BOX F# 2](https://freesound.org/people/folkman/sounds/70187/) | folkman | CC0 1.0 |
| `tanabata` | [MUSIC BOX G 2](https://freesound.org/people/folkman/sounds/70188/) | folkman | CC0 1.0 |
| `perseids` | [MUSIC BOX B 1](https://freesound.org/people/folkman/sounds/70177/) | folkman | CC0 1.0 |
| `perseids` | [MUSIC BOX G 2](https://freesound.org/people/folkman/sounds/70188/) | folkman | CC0 1.0 |
| `perseids` | [MUSIC BOX F# 2](https://freesound.org/people/folkman/sounds/70187/) | folkman | CC0 1.0 |
| `halloween` | [C4 soft](https://freesound.org/people/stamperadam/sounds/96043/) | stamperadam | CC0 1.0 |
| `halloween` | [E4 soft](https://freesound.org/people/stamperadam/sounds/96051/) | stamperadam | CC0 1.0 |
| `christmas-and-new-year-silent-night` | [MUSIC BOX C# 1](https://freesound.org/people/folkman/sounds/70179/) | folkman | CC0 1.0 |
| `christmas-and-new-year-silent-night` | [MUSIC BOX F# 2](https://freesound.org/people/folkman/sounds/70187/) | folkman | CC0 1.0 |
| `christmas-and-new-year-silent-night` | [MUSIC BOX B 1](https://freesound.org/people/folkman/sounds/70177/) | folkman | CC0 1.0 |
| `christmas-and-new-year-silent-night` | [MUSIC BOX G 1](https://freesound.org/people/folkman/sounds/70174/) | folkman | CC0 1.0 |
| `christmas-and-new-year-sugar-plum` | [G#4 soft](https://freesound.org/people/stamperadam/sounds/96059/) | stamperadam | CC0 1.0 |
| `christmas-and-new-year-sugar-plum` | [E4 soft](https://freesound.org/people/stamperadam/sounds/96051/) | stamperadam | CC0 1.0 |
| `easter` | [MUSIC BOX C# 1](https://freesound.org/people/folkman/sounds/70179/) | folkman | CC0 1.0 |
| `easter` | [MUSIC BOX G 2](https://freesound.org/people/folkman/sounds/70188/) | folkman | CC0 1.0 |
| `easter` | [MUSIC BOX B 1](https://freesound.org/people/folkman/sounds/70177/) | folkman | CC0 1.0 |
| `april-fools` | [MUSIC BOX A 2](https://freesound.org/people/folkman/sounds/70176/) | folkman | CC0 1.0 |
| `april-fools` | [MUSIC BOX C# 1](https://freesound.org/people/folkman/sounds/70179/) | folkman | CC0 1.0 |
| `april-fools` | [MUSIC BOX F# 2](https://freesound.org/people/folkman/sounds/70187/) | folkman | CC0 1.0 |
| `april-fools` | [MUSIC BOX B 1](https://freesound.org/people/folkman/sounds/70177/) | folkman | CC0 1.0 |
| `earth-day` | [G#3 soft](https://freesound.org/people/stamperadam/sounds/96057/) | stamperadam | CC0 1.0 |
| `earth-day` | [C4 soft](https://freesound.org/people/stamperadam/sounds/96043/) | stamperadam | CC0 1.0 |
| `programmers-day` | [Typing - Model M 1986](https://commons.wikimedia.org/wiki/File:Typing_-_Model_M_1986.ogg) | Raymangold22 | CC0 1.0 |
| `talk-like-a-pirate-day` | [Ship Bell Single Ring](https://freesound.org/people/Sojan/sounds/353233/) | Sojan | CC0 1.0 |
| `flock-anniversary` | [MUSIC BOX C# 1](https://freesound.org/people/folkman/sounds/70179/) | folkman | CC0 1.0 |
| `flock-anniversary` | [MUSIC BOX F# 2](https://freesound.org/people/folkman/sounds/70187/) | folkman | CC0 1.0 |
| `flock-anniversary` | [MUSIC BOX G 2](https://freesound.org/people/folkman/sounds/70188/) | folkman | CC0 1.0 |
| `friday-the-13th` | [C4 soft](https://freesound.org/people/stamperadam/sounds/96043/) | stamperadam | CC0 1.0 |
| `friday-the-13th` | [G#4 soft](https://freesound.org/people/stamperadam/sounds/96059/) | stamperadam | CC0 1.0 |
| `friday-the-13th` | [G#3 soft](https://freesound.org/people/stamperadam/sounds/96057/) | stamperadam | CC0 1.0 |
