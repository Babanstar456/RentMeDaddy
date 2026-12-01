const path = require('path');
const fs = require('fs');

const file = path.join(__dirname, '..', 'data', 'localities.json');
const { localities } = JSON.parse(fs.readFileSync(file, 'utf8'));
const byId = Object.fromEntries(localities.map((l) => [l.id, l]));

module.exports = { localities, byId };
