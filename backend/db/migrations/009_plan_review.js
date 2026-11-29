// The plan review (src/script/planReview.ts): the report of the AI review that reads the whole plan before any media is made.
module.exports = {
  name: "009_plan_review",
  async up(conn, h) {
    await h.addColumn(conn, "projects", "plan_review_json", "LONGTEXT NULL");
  },
};
