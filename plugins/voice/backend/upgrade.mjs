// The only door from the backend to what brings data to dataSchema 3. A package
// of an older schema is built without this file. Like in speech.mjs the builder
// rewrites the path.

export { migrate2to3 } from "../migrations/migrate-2-to-3.mjs";
