import * as path from 'path'
import * as fs from 'fs'
import { getPrimaryModel, splitModelRef } from '../shared/modelRef'
import { readOpenClawConfig, readSecretText } from './utils/openclaw-config-file'

interface ModelProvider {
  baseUrl?: string
  apiKey?: unknown
  models?: Array<{ id: string; name: string }>
}

interface OpenClawConfig {
  agents?: {
    defaults?: {
      model?: {
        primary?: string
      }
    }
  }
  models?: {
    providers?: {
      [key: string]: ModelProvider
    }
  }
}

/**
 * Centralized environment variable management for OpenClaw processes
 * Handles both model provider configurations and plugin/extension paths
 * Includes automatic doctor diagnostics and fixes
 */
export class OpenClawEnvironment {
  private configPath: string

  constructor(configPath: string) {
    this.configPath = configPath
  }

  /**
   * Get all environment variables needed for OpenClaw processes
   * Includes model provider configs and plugin directory paths
   */
  getEnvironmentVariables(): Record<string, string> {
    const envVars: Record<string, string> = {
      OPENCLAW_CONFIG_PATH: this.configPath,
      ...this.getModelProviderEnvironment()
    }

    return envVars
  }

  /**
   * Get model provider specific environment variables
   * Based on the currently configured primary model
   */
  private getModelProviderEnvironment(): Record<string, string> {
    try {
      const config: OpenClawConfig = readOpenClawConfig(this.configPath)

      const primaryModel = getPrimaryModel(config.agents?.defaults)
      if (!primaryModel) {
        console.log('[OpenClawEnvironment] No primary model configured, using default env vars')
        return {}
      }

      console.log(`[OpenClawEnvironment] Detected primary model: ${primaryModel}`)

      const provider = splitModelRef(primaryModel)?.provider ?? primaryModel
      console.log(`[OpenClawEnvironment] Detected provider: ${provider}`)

      const providerConfig = config.models?.providers?.[provider]
      if (!providerConfig) {
        console.log(`[OpenClawEnvironment] No configuration found for provider: ${provider}`)
        return {}
      }

      return this.getProviderSpecificEnvironment(provider, providerConfig)

    } catch (error) {
      console.error('[OpenClawEnvironment] Error reading config for model provider env vars:', error)
      return {}
    }
  }

  /**
   * Get environment variables for a specific model provider
   */
  private getProviderSpecificEnvironment(provider: string, config: ModelProvider): Record<string, string> {
    const envVars: Record<string, string> = {}
    const apiKey = readSecretText(config.apiKey)

    switch (provider) {
      case 'ollama':
        if (config.baseUrl) {
          // Extract host from baseUrl (remove /v1 suffix if present)
          const baseUrl = config.baseUrl.replace(/\/v1$/, '')
          envVars.OLLAMA_HOST = baseUrl
          console.log(`[OpenClawEnvironment] Setting OLLAMA_HOST: ${baseUrl}`)
        }
        if (apiKey) {
          envVars.OLLAMA_API_KEY = apiKey
          // Redact — these logs persist to ~/Library/Logs and are exportable
          // in-app. Mirrors the OpenAI/Gemini redaction below.
          console.log(`[OpenClawEnvironment] Setting OLLAMA_API_KEY: [REDACTED]`)
        }
        break

      // Anthropic BYOK was removed 2026-06-15. No ANTHROPIC_API_KEY env
      // var is set anymore — Claude is reached through OpenRouter, which
      // uses OPENROUTER_API_KEY.

      case 'openai':
        if (apiKey) {
          envVars.OPENAI_API_KEY = apiKey
          console.log(`[OpenClawEnvironment] Setting OPENAI_API_KEY: [REDACTED]`)
        }
        if (config.baseUrl) {
          envVars.OPENAI_BASE_URL = config.baseUrl
          console.log(`[OpenClawEnvironment] Setting OPENAI_BASE_URL: ${config.baseUrl}`)
        }
        break

      case 'google':
        if (apiKey) {
          envVars.GEMINI_API_KEY = apiKey
          console.log(`[OpenClawEnvironment] Setting GEMINI_API_KEY: [REDACTED]`)
        }
        break

      default:
        console.log(`[OpenClawEnvironment] Unknown provider: ${provider}, no env vars set`)
    }

    return envVars
  }
}
