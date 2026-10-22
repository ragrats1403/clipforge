export type ProjectSummary={title:string;status:string;workflowRuns:Array<{status:string;_count:{clips:number}}>};
const active=new Set(['QUEUED','RUNNING','WAITING','PROCESSING']);
/** Presentation-only summaries of loaded responses, not authoritative job totals. */
export function summarizeProjects(projects:readonly ProjectSummary[]){return{active:projects.filter(project=>active.has(project.workflowRuns[0]?.status??project.status)).length,clips:projects.reduce((sum,project)=>sum+(project.workflowRuns[0]?._count.clips??0),0)}}
export function filterProjects<T extends ProjectSummary>(projects:readonly T[],query:string,status:string):T[]{return projects.filter(project=>project.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())&&(status==='ALL'||(status==='ACTIVE'?active.has(project.workflowRuns[0]?.status??project.status):project.workflowRuns[0]?.status===status)))}
