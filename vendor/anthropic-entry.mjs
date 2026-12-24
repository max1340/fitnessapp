// Исходник для vendor/anthropic.js: из официального SDK Claude берём только то, что нужно странице «Еда».
// Пересобрать после обновления SDK: npm run build:anthropic
import { BaseAnthropic } from "@anthropic-ai/sdk/client";
import { Messages } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { Models } from "@anthropic-ai/sdk/resources/models";

export { BaseAnthropic as Anthropic, Messages, Models };
