import { PageHeader } from "../components/AppShell";
import { Panel } from "../components/ui";

/**
 * Settings screen (M1). CAST is local-first; configuration that exists
 * today is factual. AI configuration arrives with the interpretation layer
 * and stays opt-in.
 */
export function Settings() {
  return (
    <>
      <PageHeader
        title="Settings"
        intro="CAST runs on your machine. No account, no cloud, and nothing leaves it unless you explicitly turn that on."
      />
      <div className="flex max-w-[52rem] flex-col gap-6">
        <Panel title="How CAST runs">
          <div className="flex flex-col gap-3 text-sm leading-relaxed text-ink-2">
            <p>
              The app is a local server on this machine plus this interface.
              Deliveries, files, findings, and history are stored in CAST's own
              data directory on this disk.
            </p>
            <p>
              Imported files are never executed. Every file is hashed
              (SHA-256) on arrival, and duplicate content is flagged rather than
              silently stored twice.
            </p>
          </div>
        </Panel>

        <Panel title="AI interpretation">
          <div className="flex flex-col gap-3 text-sm leading-relaxed text-ink-2">
            <p>
              Deterministic inspection — parsers, brief checks, version
              intelligence — runs entirely locally and works with nothing
              configured.
            </p>
            <p>
              AI interpretation is optional and off by default. When enabled, it
              only connects and explains: every AI-derived note is marked{" "}
              <span className="mono">inferred</span>, must cite evidence from
              the files, and never decides a release state on its own.
            </p>
            <p className="hint">
              AI configuration is not available in this build yet. When it
              arrives it will be configured through environment variables on the
              server, never by uploading your files anywhere by default.
            </p>
          </div>
        </Panel>
      </div>
    </>
  );
}
