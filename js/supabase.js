const supabaseUrl = "https://muantngdsqojekqvrzpt.supabase.co";

const supabaseEnvironment = "production";
const configuredProject = {
    production: "https://muantngdsqojekqvrzpt.supabase.co",
    test: "https://amgybdiyqqnhrfmsnsit.supabase.co",
};
if (supabaseUrl !== configuredProject[supabaseEnvironment]) {
    throw new Error("The CSUPAK environment does not match its configured Supabase project.");
}
const supabaseKey = "sb_publishable_Cks4Vwh8qOLaTZdmLIIo8Q_NNdjrbcl";

const supabaseClient = document.currentScript?.hasAttribute("data-supabase-config-only") ? null : window.supabase.createClient(
    supabaseUrl,
    supabaseKey
);

if (["localhost", "127.0.0.1", "[::1]"].includes(window.location?.hostname) && document.body) {
    const indicator = document.createElement("div");
    const isTest = supabaseEnvironment === "test";
    indicator.id = "csupak-environment-indicator";
    indicator.textContent = isTest ? "CSUPAK-TEST" : "PRODUCTION · Live data";
    Object.assign(indicator.style, {
        position: "fixed", bottom: "0.75rem", left: "0.75rem", zIndex: "60", pointerEvents: "none",
        borderRadius: "0.5rem", padding: "0.35rem 0.65rem", color: "white",
        backgroundColor: isTest ? "#166534" : "#9a3412", fontWeight: "700", fontSize: "0.75rem",
    });
    document.body.append(indicator);
}
