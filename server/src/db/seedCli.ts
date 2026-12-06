import { seedDatabase } from './seed.js';
import { getDbPath } from './connection.js';

seedDatabase();
console.log(`Seeded Opening Folio SQLite database at ${getDbPath()}`);
