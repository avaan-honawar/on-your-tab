// Made by tools/build.mjs from site/prices/models.json, which comes from models.dev
// (MIT licence). Picodollars per token.
export const SNAPSHOT = {
 "date": "2026-12-27",
 "models": {
  "qwen/qwen3.8-flash": {
   "input": 150000,
   "output": 470000,
   "cacheRead": 16000,
   "cacheWrite": 200000,
   "perCall": 0,
   "maxOutput": 131072,
   "thinks": true
  },
  "anthropic/claude-haiku-5.5": {
   "input": 100000,
   "output": 500000,
   "cacheRead": 10000,
   "cacheWrite": 125000,
   "perCall": 0,
   "maxOutput": 128000,
   "thinks": true,
   "tiers": [
    {
     "above": 100000,
     "input": 500000,
     "output": 2500000,
     "cacheRead": 50000,
     "cacheWrite": 625000
    }
   ]
  },
  "anthropic/claude-sonnet-4.6": {
   "input": 3000000,
   "output": 15000000,
   "cacheRead": 300000,
   "cacheWrite": 3750000,
   "perCall": 0,
   "maxOutput": 128000,
   "thinks": true
  },
  "anthropic/claude-sonnet-5.6": {
   "input": 2000000,
   "output": 10000000,
   "cacheRead": 100000,
   "cacheWrite": 2500000,
   "perCall": 0,
   "maxOutput": 128000,
   "thinks": true
  },
  "anthropic/claude-opus-5.6": {
   "input": 4000000,
   "output": 20000000,
   "cacheRead": 200000,
   "cacheWrite": 5000000,
   "perCall": 0,
   "maxOutput": 128000,
   "thinks": true
  },
  "anthropic/claude-fable-5.2": {
   "input": 8000000,
   "output": 40000000,
   "cacheRead": 200000,
   "cacheWrite": 10000000,
   "perCall": 0,
   "maxOutput": 128000,
   "thinks": true
  },
  "openai/gpt-5.5": {
   "input": 5000000,
   "output": 30000000,
   "cacheRead": 500000,
   "cacheWrite": 5000000,
   "perCall": 0,
   "maxOutput": 128000,
   "thinks": true,
   "tiers": [
    {
     "above": 272000,
     "input": 10000000,
     "output": 45000000,
     "cacheRead": 1000000,
     "cacheWrite": 10000000
    }
   ]
  },
  "openai/gpt-4o-mini": {
   "input": 150000,
   "output": 600000,
   "cacheRead": 75000,
   "cacheWrite": 150000,
   "perCall": 0,
   "maxOutput": 16384,
   "thinks": false
  },
  "openai/gpt-4.1-mini": {
   "input": 400000,
   "output": 1600000,
   "cacheRead": 100000,
   "cacheWrite": 400000,
   "perCall": 0,
   "maxOutput": 32768,
   "thinks": false
  },
  "openai/gpt-4.1-nano": {
   "input": 100000,
   "output": 400000,
   "cacheRead": 30000,
   "cacheWrite": 100000,
   "perCall": 0,
   "maxOutput": 32768,
   "thinks": false
  },
  "openai/gpt-oss-120b": {
   "input": 90000,
   "output": 360000,
   "cacheRead": 90000,
   "cacheWrite": 90000,
   "perCall": 0,
   "maxOutput": 131072,
   "thinks": true
  },
  "openai/gpt-oss-20b": {
   "input": 30000,
   "output": 130000,
   "cacheRead": 30000,
   "cacheWrite": 30000,
   "perCall": 0,
   "maxOutput": 131072,
   "thinks": true
  },
  "openai/gpt-6-luna": {
   "input": 100000,
   "output": 500000,
   "cacheRead": 10000,
   "cacheWrite": 125000,
   "perCall": 0,
   "maxOutput": 128000,
   "thinks": true,
   "tiers": [
    {
     "above": 272000,
     "input": 200000,
     "output": 750000,
     "cacheRead": 20000,
     "cacheWrite": 250000
    }
   ]
  },
  "google/gemini-3.8-flash": {
   "input": 750000,
   "output": 3750000,
   "cacheRead": 75000,
   "cacheWrite": 750000,
   "perCall": 0,
   "maxOutput": 65536,
   "thinks": true
  },
  "google/gemma-4-31b-it:free": {
   "input": 0,
   "output": 0,
   "cacheRead": 0,
   "cacheWrite": 0,
   "perCall": 0,
   "maxOutput": 32768,
   "thinks": true
  },
  "deepseek/deepseek-v4-flash": {
   "input": 90000,
   "output": 180000,
   "cacheRead": 18000,
   "cacheWrite": 90000,
   "perCall": 0,
   "maxOutput": 393216,
   "thinks": true
  },
  "deepseek/deepseek-chat": {
   "input": 257400,
   "output": 1028700,
   "cacheRead": 257400,
   "cacheWrite": 257400,
   "perCall": 0,
   "maxOutput": 16000,
   "thinks": false
  },
  "nvidia/nemotron-3.5-super-vl:free": {
   "input": 0,
   "output": 0,
   "cacheRead": 0,
   "cacheWrite": 0,
   "perCall": 0,
   "maxOutput": 131072,
   "thinks": true
  }
 }
};
