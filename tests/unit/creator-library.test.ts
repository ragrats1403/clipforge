import {describe,it,expect} from 'vitest';
import {filterProjects,summarizeProjects,type ProjectSummary} from '../../apps/web/lib/creator-presentation';
const projects:ProjectSummary[]=[{title:'A conversation',status:'DRAFT',workflowRuns:[]},{title:'Research interview',status:'DRAFT',workflowRuns:[{status:'COMPLETED',_count:{clips:3}}]},{title:'Cooking',status:'DRAFT',workflowRuns:[{status:'RUNNING',_count:{clips:1}}]}];
describe('loaded creator library presentation',()=>{
 it('summarizes only actual latest runs',()=>expect(summarizeProjects(projects)).toEqual({active:1,clips:4}));
 it('reports zero rather than fictional activity for an empty workspace',()=>expect(summarizeProjects([])).toEqual({active:0,clips:0}));
 it('filters title case-insensitively without mutating input',()=>{expect(filterProjects(projects,' INTERVIEW ','ALL')).toEqual([projects[1]]);expect(projects).toHaveLength(3)});
 it('distinguishes completed and active latest runs',()=>{expect(filterProjects(projects,'','COMPLETED')).toEqual([projects[1]]);expect(filterProjects(projects,'','ACTIVE')).toEqual([projects[2]])});
 it('keeps drafts visible in the all-project library',()=>expect(filterProjects(projects,'conversation','ALL')).toEqual([projects[0]]));
 it('counts canonical WAITING workflows as active rather than idle',()=>{const waiting=[{title:'Processing source',status:'PROCESSING',workflowRuns:[{status:'WAITING',_count:{clips:0}}]}];expect(summarizeProjects(waiting).active).toBe(1);expect(filterProjects(waiting,'','ACTIVE')).toHaveLength(1)});
});
