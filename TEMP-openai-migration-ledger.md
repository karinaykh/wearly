# Wearly private pilot decisions

The owner approved an owner-only ChatGPT Site on a separate branch and asked to test the bundled closet first. The API key is a destination-scoped Cloud HTTP secret for testing. The published Worker reads its own Sites secret. Both settings keep the credential server-side. The public Gemini entry remains on its original branch and hosting service.

## Models and workflow evidence

| Workload | Private route or API | Model and check |
| --- | --- | --- |
| Recognize and crop clothes | Intake, Responses | `gpt-6.1-terra` detected a mustard top on the left and a taupe bag on the right. The Worker validates boxes and deterministically rotates, crops and sizes each piece. |
| Compose | Style, Responses | `gpt-6.2-sol` built an outfit from the 11-piece fixture and respected the locked top. |
| Revise | Restyle, Responses | `gpt-6.2-sol` changed only the shoes. The original slot and wardrobe validators also run on the Site. |
| Tidy garment photos | Image Edits | `gpt-image-2.6-flare` tidied the sample top. The reference comparison with Terra checked its colour, silhouette and pleats. The original remains usable if production tidying fails. |
| Editorial notes | Responses | `gpt-6.2-sol` wrote a brief and garment-linked notes. Existing note-length, ID and copy filters apply. |
| Editorial illustration | Image Edits | `gpt-image-2.6-sunburst` used the selected garment references. A person explicitly requests each illustration. Code adds the swatches and wordmark. |
| Quality check | Responses | `gpt-6.1-terra` compares the card to its references and allowed lettering. A geometric edge test checks the margins. The private client supplies a photo layout. A failed check returns that layout and its original garment photos. Older clients without a guide can review a best-effort image. |
| Spoken instructions | Audio Transcriptions | `gpt-transcribe` returned the longer synthetic WebM/Opus instruction accurately. A very short synthetic command was initially empty or misheard. Device microphone recording still needs an on-device check. |

## API and privacy choices

| Area | Decision |
| --- | --- |
| Instruction files and structured output | Retain the production P01, P04, P07, P09 and P10 prompts. Request JSON on the Responses endpoint and validate parsed output before applying it. Audio produces editable text. |
| State, instruction persistence and reasoning | Send the brief, constraints, current outfit, labelled references and instructions per turn. Use low reasoning effort for structured calls. Each request is independently verifiable. |
| Streaming, WebSockets and assistant phases | Existing workflows consume a complete validated outfit, transcription or image. Use request/response HTTP, propagate cancellation and bound request duration. |
| Output limits and verbosity | Existing Zod bounds and garment limits constrain presentation. Preserve the application's existing output budget and complete-result behavior. |
| Tiers, prompt caching and diagnostics | Use standard on-demand processing and the default supported caching behavior. No paid processing tier, extended cache retention or response-ID comparison is required for this one-closet pilot. |
| Data residency and retention | Keep wardrobe data in the browser and set `store:false` on Responses. No regional processing or contractual Zero Data Retention requirement was supplied or verified. |
| Tools, compaction and long conversations | These are short independent model requests. The app runs its own validators, photo operations and weather lookups. It does not delegate these actions to model tools or replay conversation history. |
| Product limits | Generate one editorial image per requested version. A daily allowance, billing, multi-user access and device-to-device closet sync were discussed as future possibilities. |

## Validation

Use `npm run typecheck`, `npm run build`, `node --experimental-strip-types --test server/validators/looks.test.ts` and `node sites/smoke.mjs`. The Worker smoke defaults to an offline provider and checks the actual response formats, image dimensions, footer swatches and render count. Its `--live` option exercises styling and targeted revision with the sample. `server/scripts/sample-openai.ts --media` exercises the model endpoints on the same fixture. A new Site deployment activates changes to its hosted secrets.
