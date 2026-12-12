/** Search-filtered project grid plus the compact latest-project row. */
import { AlertTriangle, FolderOpen, Grid2X2, RefreshCw, Trash2, X } from "lucide-react";
import type { ProjectLibraryEntry } from "../../shared/types";
import { ProjectArtwork } from "./ProjectArtwork";
import { formatMediaAvailability, formatProjectDuration, formatProjectUpdatedAt } from "./project-formatters";

export function RecentProjectsSection(props: {
  projects: ProjectLibraryEntry[];
  loading: boolean;
  disabled: boolean;
  onRefresh: () => void;
  onOpen: (project: ProjectLibraryEntry) => void;
  onDelete: (project: ProjectLibraryEntry) => void;
}) {
  return (
    <section className="grid gap-3" data-home-project-grid>
      <div className="flex items-end justify-between gap-4">
        <div><h2 className="m-0 text-base font-semibold text-white">Recent projects</h2><p className="m-0 mt-1 text-xs text-neutral-400">Continue where you left off.</p></div>
        <div className="flex items-center gap-1 rounded-xl bg-white/[0.035] p-1">
          <span className="grid size-8 place-items-center rounded-lg bg-white/[0.07] text-neutral-300" title="Grid view"><Grid2X2 size={14} /></span>
          <button className="grid size-8 place-items-center rounded-lg text-neutral-400 transition hover:bg-white/[0.055] hover:text-white disabled:opacity-40" type="button" title="Refresh projects" disabled={props.loading} onClick={props.onRefresh}><RefreshCw className={props.loading ? "animate-spin" : ""} size={14} /></button>
        </div>
      </div>

      {props.loading ? <ProjectSkeletons /> : props.projects.length === 0 ? (
        <div className="grid min-h-40 place-items-center rounded-2xl bg-white/[0.025] text-sm text-neutral-400">No saved projects yet.</div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] gap-4">
          {props.projects.slice(0, 9).map((project) => (
            <article className="group flex min-w-0 flex-col gap-2.5 overflow-hidden rounded-2xl bg-[#19191c] pb-2.5 transition-[background-color,transform] duration-200 hover:-translate-y-0.5 hover:bg-[#1e1e22]" key={`${project.id}-${project.rootPath}`} data-project-card>
              <ProjectArtwork name={project.name} index={0} duration={formatProjectDuration(project.durationMs)} thumbnailUrl={project.thumbnailUrl} fullBleed dimmed={!project.available} />
              <strong className="truncate px-3.5 text-sm font-medium text-white">{project.name}</strong>
              <p className="m-0 truncate px-3.5 text-[0.64rem] text-neutral-400">{formatProjectUpdatedAt(project.updatedAt)} · {project.available ? formatMediaAvailability(project) : "media missing"}</p>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-1.5 px-2.5">
                {project.available ? (
                  <button className="inline-flex min-h-9 items-center justify-center gap-2 rounded-xl bg-white/[0.055] text-xs font-semibold text-neutral-300 transition hover:bg-white/[0.1] hover:text-white disabled:opacity-35" type="button" disabled={props.disabled} onClick={() => props.onOpen(project)}><FolderOpen size={14} /> Open</button>
                ) : (
                  <button className="inline-flex min-h-9 cursor-not-allowed items-center justify-center gap-2 rounded-xl border border-amber-300/20 bg-amber-400/[0.08] text-xs font-semibold text-amber-300" type="button" disabled title="This project’s media files can’t be found" data-media-missing><AlertTriangle size={14} /> Media missing</button>
                )}
                <button
                  className="grid size-9 place-items-center rounded-xl bg-white/[0.035] text-neutral-400 transition hover:bg-red-500/10 hover:text-red-300 disabled:opacity-35"
                  type="button"
                  title={project.available ? "Delete project" : "Remove from Recents"}
                  aria-label={project.available ? `Delete ${project.name}` : `Remove ${project.name} from Recents`}
                  disabled={props.disabled}
                  onClick={() => props.onDelete(project)}
                >
                  {project.available ? <Trash2 size={13} /> : <X size={14} />}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function ProjectSkeletons() {
  return <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] gap-4">{[0, 1, 2].map((item) => <div className="h-56 animate-pulse rounded-2xl bg-white/[0.025]" key={item} />)}</div>;
}
