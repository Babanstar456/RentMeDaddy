const path = require('path');
const fs = require('fs');

const read = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', f), 'utf8'));
const { localities } = read('localities.json');
const { colleges } = read('colleges.json');
const byId = Object.fromEntries(localities.map((l) => [l.id, l]));

module.exports = { localities, byId, colleges };
