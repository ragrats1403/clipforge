import { z } from "zod";

const bool = z.enum(["true", "false"]).transform((value) => value === "true");
const schema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    S3_ENDPOINT: z.url(),
    S3_PUBLIC_ENDPOINT: z.url().optional(),
    S3_REGION: z.string().min(1),
    S3_BUCKET: z.string().min(3),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_FORCE_PATH_STYLE: bool.default(true),
    SIGNED_URL_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(30)
      .max(900)
      .default(300),
    SIGNED_UPLOAD_URL_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(30)
      .max(900)
      .default(300),
    MAX_UPLOAD_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(5_368_709_120)
      .default(524_288_000),
    URL_IMPORT_ENABLED: bool.default(false),
    YOUTUBE_PROVIDER_ENABLED: bool.default(false),
    YOUTUBE_API_KEY: z.string().min(1).optional(),
    TIKTOK_PROVIDER_ENABLED: bool.default(false),
    TIKTOK_CLIENT_KEY: z.string().min(1).optional(),
    TIKTOK_CLIENT_SECRET: z.string().min(1).optional(),
    TIKTOK_REDIRECT_URI: z.url().optional(),
    TIKTOK_PORTABILITY_IMPORT_ENABLED: bool.default(false),
    URL_IMPORT_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(5_368_709_120)
      .default(524_288_000),
    URL_IMPORT_DNS_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(60_000)
      .default(5_000),
    URL_IMPORT_CONNECT_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(120_000)
      .default(10_000),
    URL_IMPORT_READ_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(300_000)
      .default(30_000),
    URL_IMPORT_TOTAL_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(7_200_000)
      .default(600_000),
    URL_IMPORT_REDIRECT_LIMIT: z.coerce
      .number()
      .int()
      .min(0)
      .max(10)
      .default(5),
    URL_IMPORT_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
    MAX_VIDEO_DURATION_SECONDS: z.coerce
      .number()
      .positive()
      .max(10_800)
      .default(10_800),
    FFMPEG_PATH: z.string().min(1).default("ffmpeg"),
    FFPROBE_PATH: z.string().min(1).default("ffprobe"),
    MEDIA_TEMP_DIR: z.string().min(1).default(".clip-platform-media"),
    MEDIA_PROCESS_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(7_200_000)
      .default(1_800_000),
    TRANSCRIPTION_PROVIDER: z
      .enum(["deterministic-test", "whisper-http"])
      .default("deterministic-test"),
    DETERMINISTIC_TRANSCRIPTION_FAIL_ONCE: bool.default(false),
    TRANSCRIPTION_MODEL: z.string().min(1).max(100).default("fixture-v1"),
    TRANSCRIPTION_ENDPOINT: z
      .url()
      .default("http://127.0.0.1:8000/v1/audio/transcriptions"),
    TRANSCRIPTION_API_KEY: z.string().optional(),
    TRANSCRIPTION_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(7_200_000)
      .default(1_800_000),
    TRANSCRIPT_PAGE_MAX: z.coerce.number().int().min(10).max(500).default(200),
    MIN_CLIP_DURATION_SECONDS: z.coerce
      .number()
      .positive()
      .max(300)
      .default(15),
    TARGET_CLIP_DURATION_SECONDS: z.coerce
      .number()
      .positive()
      .max(300)
      .default(35),
    MAX_CLIP_DURATION_SECONDS: z.coerce
      .number()
      .positive()
      .max(600)
      .default(60),
    BOUNDARY_SEARCH_RADIUS_SECONDS: z.coerce
      .number()
      .positive()
      .max(30)
      .default(5),
    MAX_RAW_WINDOWS: z.coerce.number().int().min(1).max(5000).default(500),
    MAX_FINAL_CANDIDATES: z.coerce.number().int().min(1).max(200).default(50),
    OVERLAP_IOU_THRESHOLD: z.coerce.number().min(0).max(1).default(0.65),
    MIN_CANDIDATE_WORDS: z.coerce.number().int().min(1).max(1000).default(8),
    INFERRED_SPEECH_GAP_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(10000)
      .default(500),
    STRONG_SPEECH_GAP_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(30000)
      .default(1200),
    CANDIDATE_DIVERSITY_RADIUS_SECONDS: z.coerce
      .number()
      .positive()
      .max(600)
      .default(60),
    MAX_CANDIDATES_PER_REGION: z.coerce
      .number()
      .int()
      .min(1)
      .max(20)
      .default(3),
    CANDIDATE_PAGE_MAX: z.coerce.number().int().min(10).max(500).default(100),
    SEMANTIC_PROVIDER: z
      .enum(["deterministic-test", "openai-compatible"])
      .default("deterministic-test"),
    SEMANTIC_MODEL: z.string().min(1).max(200).default("semantic-fixture-v1"),
    SEMANTIC_ENDPOINT: z
      .url()
      .default("https://api.openai.com/v1/chat/completions"),
    SEMANTIC_API_KEY: z.string().optional(),
    SEMANTIC_STRUCTURED_OUTPUT_MODE: z
      .enum(["strict-json-schema", "json-object"])
      .default("strict-json-schema"),
    SEMANTIC_SEED: z.coerce.number().int().min(0).max(2_147_483_647).optional(),
    SEMANTIC_MAX_OUTPUT_TOKENS: z.coerce
      .number()
      .int()
      .min(128)
      .max(4096)
      .default(1024),
    SEMANTIC_REASONING_EFFORT: z
      .enum(["none", "low", "medium", "high"])
      .optional(),
    SEMANTIC_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(600000)
      .default(120000),
    SEMANTIC_BATCH_SIZE: z.coerce.number().int().min(1).max(20).default(8),
    SEMANTIC_SHORTLIST_SIZE: z.coerce.number().int().min(1).max(50).default(15),
    SEMANTIC_MAX_CANDIDATE_CHARS: z.coerce
      .number()
      .int()
      .min(100)
      .max(10000)
      .default(4000),
    SEMANTIC_PRE_CONTEXT_SECONDS: z.coerce.number().min(0).max(120).default(10),
    SEMANTIC_POST_CONTEXT_SECONDS: z.coerce
      .number()
      .min(0)
      .max(120)
      .default(10),
    SEMANTIC_PROVIDER_MAX_RETRIES: z.coerce
      .number()
      .int()
      .min(0)
      .max(5)
      .default(2),
    SEMANTIC_PAGE_MAX: z.coerce.number().int().min(10).max(500).default(100),
    REFINEMENT_PRE_MAX_SECONDS: z.coerce.number().min(0).max(60).default(12),
    REFINEMENT_POST_MAX_SECONDS: z.coerce.number().min(0).max(60).default(12),
    REFINEMENT_MAX_START_OPTIONS: z.coerce
      .number()
      .int()
      .min(1)
      .max(10)
      .default(5),
    REFINEMENT_MAX_END_OPTIONS: z.coerce
      .number()
      .int()
      .min(1)
      .max(10)
      .default(5),
    REFINEMENT_MAX_RANGE_OPTIONS: z.coerce
      .number()
      .int()
      .min(1)
      .max(30)
      .default(12),
    FINAL_MIN_CLIP_SECONDS: z.coerce.number().positive().max(300).default(10),
    FINAL_MAX_CLIP_SECONDS: z.coerce.number().positive().max(600).default(75),
    TOP_SEMANTIC_CANDIDATES: z.coerce.number().int().min(1).max(50).default(12),
    FINAL_MAX_CLIPS: z.coerce.number().int().min(1).max(20).default(8),
    FINAL_OVERLAP_IOU_THRESHOLD: z.coerce.number().min(0).max(1).default(0.65),
    REFINEMENT_BATCH_SIZE: z.coerce.number().int().min(1).max(10).default(4),
    REFINEMENT_MAX_CONTEXT_CHARS: z.coerce
      .number()
      .int()
      .min(100)
      .max(10000)
      .default(2000),
    FINAL_SELECTION_PAGE_MAX: z.coerce
      .number()
      .int()
      .min(10)
      .max(500)
      .default(100),
    RENDER_VIDEO_CODEC: z.literal("libx264").default("libx264"),
    RENDER_CRF: z.coerce.number().int().min(0).max(51).default(22),
    RENDER_PRESET: z
      .enum([
        "ultrafast",
        "superfast",
        "veryfast",
        "faster",
        "fast",
        "medium",
        "slow",
      ])
      .default("fast"),
    RENDER_PIXEL_FORMAT: z.literal("yuv420p").default("yuv420p"),
    RENDER_AUDIO_CODEC: z.literal("aac").default("aac"),
    RENDER_AUDIO_BITRATE: z
      .string()
      .regex(/^\d+k$/)
      .default("160k"),
    RENDER_AUDIO_SAMPLE_RATE: z.coerce
      .number()
      .int()
      .min(8000)
      .max(192000)
      .default(48000),
    RENDER_MAX_DIMENSION: z.coerce
      .number()
      .int()
      .min(16)
      .max(16384)
      .default(1920),
    RENDER_MAX_OUTPUT_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(5_368_709_120)
      .default(1_073_741_824),
    RENDER_DURATION_TOLERANCE_MS: z.coerce
      .number()
      .int()
      .min(20)
      .max(2000)
      .default(250),
    RENDER_PROCESS_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(7_200_000)
      .default(1_800_000),
    RENDER_TEMP_DIR: z.string().min(1).default(".clip-platform-render"),
    CAPTION_MAX_CUE_DURATION_MS: z.coerce
      .number()
      .int()
      .min(250)
      .max(15000)
      .default(4000),
    CAPTION_MAX_CUE_CHARACTERS: z.coerce
      .number()
      .int()
      .min(10)
      .max(500)
      .default(84),
    CAPTION_PAUSE_BOUNDARY_MS: z.coerce
      .number()
      .int()
      .min(50)
      .max(5000)
      .default(600),
    CAPTION_TIMELINE_TOLERANCE_MS: z.coerce
      .number()
      .int()
      .min(0)
      .max(2000)
      .default(250),
    CAPTION_MAX_ARTIFACT_BYTES: z.coerce
      .number()
      .int()
      .min(64)
      .max(10_485_760)
      .default(1_048_576),
    CAPTION_PAGE_MAX: z.coerce.number().int().min(10).max(500).default(200),
    REFRAME_SAMPLE_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(5000)
      .default(500),
    REFRAME_PROVIDER: z
      .enum(["local-center-fallback", "local-onnx-face"])
      .default("local-center-fallback"),
    REFRAME_MODEL_PATH: z
      .string()
      .min(1)
      .default(".models/reframe/version-RFB-320.onnx"),
    REFRAME_MODEL_SHA256: z
      .string()
      .regex(/^[a-fA-F0-9]{64}$/)
      .default(
        "34cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017",
      ),
    REFRAME_DETECTION_CONFIDENCE: z.coerce
      .number()
      .min(0.1)
      .max(1)
      .default(0.7),
    REFRAME_MAX_DETECTIONS: z.coerce.number().int().min(1).max(20).default(10),
    REFRAME_EXECUTION_PROVIDER: z.enum(["cpu", "dml"]).default("cpu"),
    REFRAME_ANALYSIS_MAX_DIMENSION: z.coerce
      .number()
      .pipe(z.literal(640))
      .default(640),
    REFRAME_MAX_FRAMES: z.coerce.number().int().min(2).max(2000).default(241),
    REFRAME_CONFIDENCE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.55),
    REFRAME_SMOOTHING_FACTOR: z.coerce.number().min(0.01).max(1).default(0.35),
    REFRAME_DEAD_ZONE_FRACTION: z.coerce.number().min(0).max(0.8).default(0.2),
    REFRAME_MAX_NORMALIZED_SPEED_PER_SECOND: z.coerce
      .number()
      .positive()
      .max(10)
      .default(0.8),
    REFRAME_HOLD_DURATION_MS: z.coerce
      .number()
      .int()
      .min(0)
      .max(10000)
      .default(1500),
    REFRAME_CENTER_RETURN_FACTOR: z.coerce
      .number()
      .min(0.01)
      .max(1)
      .default(0.15),
    REFRAME_COMPRESSION_THRESHOLD_PIXELS: z.coerce
      .number()
      .int()
      .min(1)
      .max(1000)
      .default(12),
    REFRAME_MAX_KEYFRAME_GAP_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(10000)
      .default(2000),
    REFRAME_MAX_KEYFRAMES_PER_MINUTE: z.coerce
      .number()
      .int()
      .min(2)
      .max(1000)
      .default(120),
    REFRAME_PROCESS_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(7200000)
      .default(1800000),
    REFRAME_TEMP_DIR: z.string().min(1).default(".clip-platform-reframe"),
    REFRAME_PAGE_MAX: z.coerce.number().int().min(10).max(1000).default(500),
    FINAL_COMPOSITION_CRF: z.coerce.number().int().min(0).max(51).default(21),
    FINAL_COMPOSITION_PRESET: z.enum(["fast", "medium"]).default("fast"),
    FINAL_COMPOSITION_AUDIO_BITRATE: z
      .string()
      .regex(/^\d+k$/)
      .default("160k"),
    FINAL_COMPOSITION_MAX_OUTPUT_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(5_368_709_120)
      .default(1_073_741_824),
    FINAL_COMPOSITION_DURATION_TOLERANCE_MS: z.coerce
      .number()
      .int()
      .min(20)
      .max(2000)
      .default(250),
    FINAL_COMPOSITION_PROCESS_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(7_200_000)
      .default(1_800_000),
    FINAL_COMPOSITION_TEMP_DIR: z
      .string()
      .min(1)
      .default(".clip-platform-composition"),
    FINAL_COMPOSITION_FONT_NAME: z.string().min(1).max(100).default("Arial"),
    FINAL_COMPOSITION_FONT_SIZE: z.coerce
      .number()
      .int()
      .min(24)
      .max(160)
      .default(72),
    FINAL_COMPOSITION_MAX_LINE_CHARACTERS: z.coerce
      .number()
      .int()
      .min(10)
      .max(80)
      .default(38),
    ENHANCED_COMPOSITION_TEMP_DIR: z
      .string()
      .min(1)
      .default(".clip-platform-enhanced-composition"),
    ENHANCED_COMPOSITION_ENCODER_THREADS: z.coerce
      .number()
      .int()
      .min(1)
      .max(16)
      .default(2),
    API_HOST: z.string().min(1).default("0.0.0.0"),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    WORKER_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(3002),
    SHUTDOWN_GRACE_PERIOD_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(300000)
      .default(30000),
    BUILD_VERSION: z.string().min(1).max(100).default("development"),
    BUILD_COMMIT: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,100}$/)
      .default("unknown"),
    BUILD_TIMESTAMP: z.string().datetime().optional(),
    METRICS_TOKEN: z.string().min(32).optional(),
    TRUST_PROXY: bool.default(false),
    WEB_ORIGIN: z.url(),
    APP_PUBLIC_URL: z.url().default("http://localhost:3000"),
    PRODUCT_NAME: z.string().min(1).max(100).default("ClipForge"),
    BILLING_ENABLED: bool.default(false),
    STRIPE_SECRET_KEY: z.string().min(1).optional(),
    STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
    STRIPE_STARTER_PRICE_ID: z.string().min(1).optional(),
    STRIPE_CREATOR_PRICE_ID: z.string().min(1).optional(),
    STRIPE_PRO_PRICE_ID: z.string().min(1).optional(),
    ACTION_TOKEN_SIGNING_KEY: z
      .string()
      .min(32)
      .default("development-only-account-action-key-change-me"),
    QUEUE_NAMESPACE: z.string().optional(),
    DEPLOYMENT_PROFILE: z.enum(["standard", "private-staging-acceptance"]).default("standard"),
    PRIVATE_STAGING_MAIL_SINK: bool.default(false),
    EMAIL_PROVIDER: z.enum(["test-smtp", "smtp"]).default("test-smtp"),
    EMAIL_FROM: z.string().email().default("no-reply@clip.local"),
    SMTP_HOST: z.string().min(1).default("127.0.0.1"),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
    SMTP_SECURE: bool.default(false),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    EMAIL_VERIFICATION_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(604800)
      .default(86400),
    PASSWORD_RESET_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(86400)
      .default(3600),
    ACCOUNT_ACTION_RATE_LIMIT_WINDOW_SECONDS: z.coerce
      .number()
      .int()
      .min(1)
      .max(86400)
      .default(60),
    ACCOUNT_ACTION_RATE_LIMIT_MAX_ATTEMPTS: z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(3),
    EMAIL_DELIVERY_MAX_ATTEMPTS: z.coerce
      .number()
      .int()
      .min(1)
      .max(20)
      .default(5),
    EMAIL_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(120000)
      .default(10000),
    WORKER_ID: z.string().min(1).max(100).default("local-worker"),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(2),
    MAX_JOB_RETRIES: z.coerce.number().int().min(0).max(10).default(3),
    WORKER_LEASE_DURATION_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(300000)
      .default(30000),
    WORKER_HEARTBEAT_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(60000)
      .default(10000),
    OUTBOX_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(60000)
      .default(1000),
    RECONCILIATION_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(500)
      .max(300000)
      .default(5000),
    WORKFLOW_RECONCILIATION_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(250)
      .max(60000)
      .default(1000),
    AUTH_MODE: z.enum(["dev", "session"]).default("dev"),
    DEV_AUTH_ENABLED: bool.default(false),
    SESSION_COOKIE_NAME: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/)
      .default("clip_session"),
    SESSION_COOKIE_SECURE: bool.default(false),
    SESSION_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(1)
      .max(31_536_000)
      .default(2_592_000),
    SESSION_LAST_SEEN_INTERVAL_SECONDS: z.coerce
      .number()
      .int()
      .min(30)
      .max(86_400)
      .default(300),
    MFA_ENCRYPTION_KEY: z.string().regex(/^[A-Za-z0-9+/]{43}=$/, "MFA_ENCRYPTION_KEY must be a base64-encoded 32-byte key").default("ZGV2ZWxvcG1lbnQtbWZhLWtleS0zMi1ieXRlcyEhISE="),
    MFA_KEY_VERSION: z.string().min(1).max(50).default("v1"),
    MFA_DECRYPTION_KEYS: z.string().optional(),
    MFA_CHALLENGE_TTL_SECONDS: z.coerce.number().int().min(60).max(1800).default(600),
    MFA_STEP_UP_TTL_SECONDS: z.coerce.number().int().min(60).max(1800).default(300),
    MFA_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
    MFA_RATE_LIMIT_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    AUTH_RATE_LIMIT_WINDOW_SECONDS: z.coerce
      .number()
      .int()
      .min(1)
      .max(3600)
      .default(60),
    AUTH_RATE_LIMIT_MAX_ATTEMPTS: z.coerce
      .number()
      .int()
      .min(1)
      .max(1000)
      .default(10),
    USAGE_VIDEO_SECONDS_PER_PERIOD: z.coerce
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .default(10800),
    USAGE_WORKFLOW_RUNS_PER_PERIOD: z.coerce
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .default(100),
    USAGE_FINAL_CLIPS_PER_PERIOD: z.coerce
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .default(800),
    USAGE_FINAL_OUTPUT_SECONDS_PER_PERIOD: z.coerce
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .default(36000),
    USAGE_EDIT_RENDER_SECONDS_PER_PERIOD: z.coerce
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .default(36000),
    USAGE_STORAGE_BYTES: z.coerce
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .default(21474836480),
    USAGE_MAX_CONCURRENT_WORKFLOWS: z.coerce
      .number()
      .int()
      .min(1)
      .max(1000)
      .default(2),
    USAGE_MAX_SOURCE_UPLOAD_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(Number.MAX_SAFE_INTEGER)
      .default(524288000),
    USAGE_UPLOAD_RESERVATION_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(30)
      .max(86400)
      .default(900),
    USAGE_WORKFLOW_RESERVATION_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(300)
      .max(604800)
      .default(86400),
    ORPHAN_GRACE_PERIOD_HOURS: z.coerce
      .number()
      .int()
      .min(24)
      .max(8760)
      .default(72),
    SCRATCH_RETENTION_HOURS: z.coerce
      .number()
      .int()
      .min(1)
      .max(720)
      .default(24),
    SESSION_RETENTION_DAYS: z.coerce
      .number()
      .int()
      .min(1)
      .max(3650)
      .default(30),
    ACTION_TOKEN_RETENTION_DAYS: z.coerce
      .number()
      .int()
      .min(1)
      .max(3650)
      .default(30),
    EMAIL_DELIVERY_RETENTION_DAYS: z.coerce
      .number()
      .int()
      .min(1)
      .max(3650)
      .default(90),
    USAGE_RESERVATION_RETENTION_DAYS: z.coerce
      .number()
      .int()
      .min(1)
      .max(3650)
      .default(90),
    OUTBOX_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
    MAINTENANCE_BATCH_SIZE: z.coerce
      .number()
      .int()
      .min(1)
      .max(10000)
      .default(500),
    MAINTENANCE_SCRATCH_ROOT: z
      .string()
      .min(1)
      .default(".clip-platform-scratch"),
  })
  .superRefine((config, context) => {
    if (config.NODE_ENV === 'production' && config.S3_PUBLIC_ENDPOINT && !config.S3_PUBLIC_ENDPOINT.startsWith('https://'))
      context.addIssue({ code: 'custom', path: ['S3_PUBLIC_ENDPOINT'], message: 'Production browser-facing storage must use HTTPS' });
    if (config.STRIPE_SECRET_KEY?.startsWith("sk_live_"))
      context.addIssue({ code: "custom", path: ["STRIPE_SECRET_KEY"], message: "Phase 3E accepts Stripe test-mode keys only" });
    if (config.STRIPE_SECRET_KEY && !config.STRIPE_SECRET_KEY.startsWith("sk_test_"))
      context.addIssue({ code: "custom", path: ["STRIPE_SECRET_KEY"], message: "Stripe secret key must be a test-mode sk_test_ key" });
    if (config.BILLING_ENABLED) {
      for (const key of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_STARTER_PRICE_ID", "STRIPE_CREATOR_PRICE_ID", "STRIPE_PRO_PRICE_ID"] as const)
        if (!config[key]) context.addIssue({ code: "custom", path: [key], message: `${key} is required when billing is enabled` });
    }
    if (config.NODE_ENV === "production" && config.DEV_AUTH_ENABLED) {
      context.addIssue({
        code: "custom",
        path: ["DEV_AUTH_ENABLED"],
        message: "Development authentication cannot be enabled in production",
      });
    }
    if (config.NODE_ENV === "production" && config.AUTH_MODE !== "session")
      context.addIssue({
        code: "custom",
        path: ["AUTH_MODE"],
        message: "Production authentication mode must be session",
      });
    if (config.NODE_ENV === "production" && !config.SESSION_COOKIE_SECURE)
      context.addIssue({
        code: "custom",
        path: ["SESSION_COOKIE_SECURE"],
        message: "Production session cookies must be Secure",
      });
    const privateMail = config.DEPLOYMENT_PROFILE === "private-staging-acceptance";
    if (privateMail || config.PRIVATE_STAGING_MAIL_SINK) {
      if (!privateMail || !config.PRIVATE_STAGING_MAIL_SINK || config.NODE_ENV !== "production" ||
          config.AUTH_MODE !== "session" || config.DEV_AUTH_ENABLED || !config.SESSION_COOKIE_SECURE ||
          config.EMAIL_PROVIDER !== "smtp" || config.SMTP_HOST !== "private-staging-mailpit" ||
          config.SMTP_PORT !== 1025 || config.SMTP_SECURE || config.SMTP_USER || config.SMTP_PASSWORD ||
          config.QUEUE_NAMESPACE !== "clip-google-staging" ||
          new URL(config.DATABASE_URL).pathname !== "/clip_google_staging" ||
          !config.APP_PUBLIC_URL.startsWith("https://") || !config.EMAIL_FROM.endsWith("@clipforge.invalid"))
        context.addIssue({ code: "custom", path: ["PRIVATE_STAGING_MAIL_SINK"], message: "Invalid private staging mail sink authorization/configuration" });
    }
    if (config.NODE_ENV === "production" && config.EMAIL_PROVIDER !== "smtp")
      context.addIssue({
        code: "custom",
        path: ["EMAIL_PROVIDER"],
        message: "Production must use the SMTP email provider",
      });
    if (
      config.NODE_ENV === "production" &&
      /^(localhost|127\.0\.0\.1|mailpit|private-staging-mailpit)$/i.test(config.SMTP_HOST) && !privateMail
    )
      context.addIssue({
        code: "custom",
        path: ["SMTP_HOST"],
        message: "Production cannot use a local or Mailpit SMTP host",
      });
    if (
      config.NODE_ENV === "production" &&
      config.ACTION_TOKEN_SIGNING_KEY ===
        "development-only-account-action-key-change-me"
    )
      context.addIssue({
        code: "custom",
        path: ["ACTION_TOKEN_SIGNING_KEY"],
        message: "Production requires an explicit account-action signing key",
      });
    if (config.NODE_ENV === "production" && config.MFA_ENCRYPTION_KEY === "ZGV2ZWxvcG1lbnQtbWZhLWtleS0zMi1ieXRlcyEhISE=")
      context.addIssue({code:"custom",path:["MFA_ENCRYPTION_KEY"],message:"Production requires an explicit MFA encryption key"});
    if(config.MFA_DECRYPTION_KEYS){for(const item of config.MFA_DECRYPTION_KEYS.split(',')){const [version,key]=item.split(':');if(!version||!key||!/^[A-Za-z0-9+/]{43}=$/.test(key))context.addIssue({code:'custom',path:['MFA_DECRYPTION_KEYS'],message:'MFA decryption key ring must contain version:base64key entries'});}}
    if (
      config.NODE_ENV === "production" &&
      !config.APP_PUBLIC_URL.startsWith("https://")
    )
      context.addIssue({
        code: "custom",
        path: ["APP_PUBLIC_URL"],
        message: "Production public URL must use HTTPS",
      });
    if (config.NODE_ENV === "production" && !config.METRICS_TOKEN)
      context.addIssue({
        code: "custom",
        path: ["METRICS_TOKEN"],
        message: "Production requires a metrics bearer token",
      });
    if (
      config.NODE_ENV === "production" &&
      config.DATABASE_URL.includes("clip_dev_password")
    )
      context.addIssue({
        code: "custom",
        path: ["DATABASE_URL"],
        message: "Production database URL cannot use development credentials",
      });
    if (
      config.NODE_ENV === "production" &&
      config.S3_SECRET_ACCESS_KEY === "clip_dev_secret_key"
    )
      context.addIssue({
        code: "custom",
        path: ["S3_SECRET_ACCESS_KEY"],
        message: "Production object storage cannot use development credentials",
      });
    if (
      config.NODE_ENV === "production" &&
      config.TRANSCRIPTION_PROVIDER === "deterministic-test"
    ) {
      context.addIssue({
        code: "custom",
        path: ["TRANSCRIPTION_PROVIDER"],
        message:
          "Deterministic test transcription cannot be enabled in production",
      });
    }
    if (
      config.NODE_ENV === "production" &&
      config.DETERMINISTIC_TRANSCRIPTION_FAIL_ONCE
    )
      context.addIssue({
        code: "custom",
        path: ["DETERMINISTIC_TRANSCRIPTION_FAIL_ONCE"],
        message:
          "Deterministic failure injection cannot be enabled in production",
      });
    if (
      config.NODE_ENV === "production" &&
      config.SEMANTIC_PROVIDER === "deterministic-test"
    )
      context.addIssue({
        code: "custom",
        path: ["SEMANTIC_PROVIDER"],
        message:
          "Deterministic semantic ranking cannot be enabled in production",
      });
    if (
      config.WORKER_HEARTBEAT_INTERVAL_MS * 2 >
      config.WORKER_LEASE_DURATION_MS
    ) {
      context.addIssue({
        code: "custom",
        path: ["WORKER_HEARTBEAT_INTERVAL_MS"],
        message:
          "Heartbeat interval must be at most half the worker lease duration",
      });
    }
    if (
      !(
        config.MIN_CLIP_DURATION_SECONDS <=
          config.TARGET_CLIP_DURATION_SECONDS &&
        config.TARGET_CLIP_DURATION_SECONDS <= config.MAX_CLIP_DURATION_SECONDS
      )
    ) {
      context.addIssue({
        code: "custom",
        path: ["TARGET_CLIP_DURATION_SECONDS"],
        message: "Clip duration must satisfy minimum <= target <= maximum",
      });
    }
    if (config.STRONG_SPEECH_GAP_MS < config.INFERRED_SPEECH_GAP_MS)
      context.addIssue({
        code: "custom",
        path: ["STRONG_SPEECH_GAP_MS"],
        message: "Strong speech gap must be at least the inferred speech gap",
      });
    if (config.FINAL_MIN_CLIP_SECONDS > config.FINAL_MAX_CLIP_SECONDS)
      context.addIssue({
        code: "custom",
        path: ["FINAL_MAX_CLIP_SECONDS"],
        message: "Final clip maximum must be at least the minimum",
      });
    if (config.FINAL_MAX_CLIPS > config.TOP_SEMANTIC_CANDIDATES)
      context.addIssue({
        code: "custom",
        path: ["FINAL_MAX_CLIPS"],
        message:
          "Final clip count cannot exceed the refined semantic candidate count",
      });
    if (config.RENDER_MAX_DIMENSION % 2 !== 0)
      context.addIssue({
        code: "custom",
        path: ["RENDER_MAX_DIMENSION"],
        message: "Render maximum dimension must be even",
      });
    if (config.REFRAME_ANALYSIS_MAX_DIMENSION % 2 !== 0)
      context.addIssue({
        code: "custom",
        path: ["REFRAME_ANALYSIS_MAX_DIMENSION"],
        message: "Reframe analysis dimension must be even",
      });
  });

export type AppConfig = z.infer<typeof schema>;
let cached: AppConfig | undefined;
export function loadConfig(
  environment: NodeJS.ProcessEnv = process.env,
): AppConfig {
  if (environment === process.env && cached) return cached;
  const result = schema.safeParse(environment);
  if (!result.success)
    throw new Error(`Invalid configuration: ${z.prettifyError(result.error)}`);
  if (environment === process.env) cached = result.data;
  return result.data;
}
