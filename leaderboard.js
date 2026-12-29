// Best finish times, kept in a small JSON file.
const fs = require('fs');
const path = require('path');

module.exports = function createLeaderboard(dir) {
  const file = path.join(dir, 'leaderboard.json');
  let rows = [];
  try { rows = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') console.error('Could not read leaderboard:', e.message); }
  return {
    top: () => rows.slice(0, 10),
    add(row) {
      rows.push(row);
      rows.sort((a, b) => a.time - b.time || a.crashes - b.crashes);
      rows = rows.slice(0, 100);
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file + '.tmp', JSON.stringify(rows));
        fs.renameSync(file + '.tmp', file);
      } catch (e) { console.error('Could not save leaderboard:', e.message); }
    },
  };
};
