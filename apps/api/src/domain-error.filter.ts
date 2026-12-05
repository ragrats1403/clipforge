import { ArgumentsHost, Catch, ExceptionFilter } from "@nestjs/common";
import { DomainError } from "@clip/shared";
import type { Response } from "express";

@Catch(DomainError)
export class DomainErrorFilter implements ExceptionFilter {
  catch(error: DomainError, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(error.status)
      .json({
        error: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {})
      });
  }
}
