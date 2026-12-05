import { ApiProperty } from "@nestjs/swagger";
import {
  IsIn,
  IsInt,
  IsString,
  MaxLength,
  Min,
  MinLength
} from "class-validator";

export class CreateMediaUploadDto {
  @ApiProperty({ example: "source.mp4", maxLength: 255 })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fileName!: string;
  @ApiProperty({ enum: ["video/mp4", "video/quicktime", "video/webm"] })
  @IsString()
  @IsIn(["video/mp4", "video/quicktime", "video/webm"])
  contentType!: "video/mp4" | "video/quicktime" | "video/webm";
  @ApiProperty({ example: 1024000 }) @IsInt() @Min(1) sizeBytes!: number;
}
