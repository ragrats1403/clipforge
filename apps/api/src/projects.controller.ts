import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards
} from "@nestjs/common";
import { ApiHeader, ApiTags } from "@nestjs/swagger";
import { DevAuthGuard, type AuthenticatedRequest } from "./security.js";
import { ProjectsService } from "./projects.service.js";
import { AuthService } from "./auth.service.js";
@ApiTags("projects")
@ApiHeader({ name: "x-dev-user-id", required: true })
@ApiHeader({ name: "x-workspace-id", required: true })
@UseGuards(DevAuthGuard)
@Controller("projects")
export class ProjectsController {
  constructor(
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(AuthService) private readonly auth: AuthService
  ) {}
  @Post() create(@Req() r: AuthenticatedRequest, @Body() b: unknown) {
    return this.projects.create(r.principal, b);
  }
  @Get() list(@Req() r: AuthenticatedRequest) {
    return this.projects.list(r.principal);
  }
  @Get(":id") get(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.projects.get(r.principal, id);
  }
  @Delete(":id") deleteProjectAndMedia(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.projects.deleteProjectAndMedia(r.principal, id);
  }
  @Post(":id/archive") archive(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.projects.archive(r.principal, id);
  }
  @Post(":id/source") source(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() b: unknown
  ) {
    return this.projects.attachSource(r.principal, id, b);
  }
  @Post(":id/workflow-runs") async start(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() b: unknown
  ) {
    await this.auth.requireVerified(r.principal.userId);
    return this.projects.start(r.principal, id, b);
  }
  @Get(":id/workflow-runs/:runId") run(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("runId", ParseUUIDPipe) runId: string
  ) {
    return this.projects.run(r.principal, id, runId);
  }
  @Post(":id/workflow-runs/:runId/cancel") cancel(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("runId", ParseUUIDPipe) runId: string
  ) {
    return this.projects.cancel(r.principal, id, runId);
  }
  @Post(":id/workflow-runs/:runId/retry") retry(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("runId", ParseUUIDPipe) runId: string
  ) {
    return this.projects.retry(r.principal, id, runId);
  }
  @Get(":id/workflow-runs/:runId/clips") clips(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("runId", ParseUUIDPipe) runId: string
  ) {
    return this.projects.clips(r.principal, id, runId);
  }
  @Get(":id/workflow-runs/:runId/clips/:clipId/download") download(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("runId", ParseUUIDPipe) runId: string,
    @Param("clipId", ParseUUIDPipe) clipId: string
  ) {
    return this.projects.download(r.principal, id, runId, clipId);
  }
}
