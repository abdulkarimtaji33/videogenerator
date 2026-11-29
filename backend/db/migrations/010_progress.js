// Live progress (src/progress/tracker.ts): the step list with percentages shown on the project page, and the measured
// step times the "time left" estimate is made from. The stage text also gets room for "clip 4 of 8 - Flow 63%".
module.exports = {
  name: "010_progress",
  async up(conn, h) {
    await conn.query("ALTER TABLE projects MODIFY stage VARCHAR(160) NOT NULL DEFAULT 'draft'");
    await h.addColumn(conn, "projects", "progress_json", "MEDIUMTEXT NULL");
    await conn.query(`
      CREATE TABLE IF NOT EXISTS step_timings (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        project_id INT NULL,
        step VARCHAR(48) NOT NULL,
        units INT NOT NULL DEFAULT 1,
        ms INT NOT NULL,
        provider VARCHAR(48) NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_step_timings_step (step, created_at)
      ) ENGINE=InnoDB`);
  },
};
