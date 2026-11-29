// Which text model(s) really wrote a project's plan (for example "gemini:gemini-3.5-flash-lite"). The old plan_source column is a fixed
// list ('claude' or 'openai') that nothing set, so it always said "openai" whatever model was used.
module.exports = {
  name: "008_text_models",
  async up(conn, h) {
    await h.addColumn(conn, "projects", "text_models", "VARCHAR(80) NULL");
  },
};
