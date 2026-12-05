import { ApiProperty } from "@nestjs/swagger";
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength
} from "class-validator";

export class CreateSyntheticJobDto {
  @ApiProperty({ example: "hello", maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  message!: string;
  @ApiProperty({ example: 3, minimum: 1, maximum: 100 })
  @IsInt()
  @Min(1)
  @Max(100)
  repeat!: number;
  @ApiProperty({ required: false, default: false })
  @IsOptional()
  @IsBoolean()
  failOnce?: boolean;
}
