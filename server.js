// server.js
import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { cors } from 'hono/cors'
import { serveStatic } from '@hono/node-server/serve-static'
import Anthropic from '@anthropic-ai/sdk'
import { spawn } from 'child_process'
import { writeFile, mkdir, copyFile } from 'fs/promises'
import { randomUUID } from 'crypto'
import { tmpdir } from 'os'
import path from 'path'

const app = new Hono()
const client = new Anthropic()

const jobs = new Map()

app.use('*', cors({
  origin: 'http://localhost:5173'
}))

app.use('/videos/*', serveStatic({ root: './' }))

app.post('/render', async (c) => {
    const { prompt } = await c.req.json()
    const jobId = randomUUID()

    jobs.set(jobId, { status: 'pending' })

    processJob(jobId, prompt).catch(err => {
        jobs.set(jobId, { status: 'error', message: err.message })
    })

    return c.json({ jobId })
})

app.get('/jobs/:id', (c) => {
    const job = jobs.get(c.req.param('id'))
    if (!job) return c.json({ error: 'Not found' }, 404)
    return c.json(job)
})

async function processJob(jobId, prompt) {
    jobs.set(jobId, { status: 'generating' })

    const aiOutput = await generateManimCode(prompt)

    if (aiOutput.error) {
        jobs.set(jobId, { status: 'rejected', message: aiOutput.error })
        return
    }

    const { script, meta, success: successMessage } = aiOutput
    const { animName, scene } = parseMeta(meta)

    const workDir = path.join(tmpdir(), jobId)
    await mkdir(workDir, { recursive: true })
    await writeFile(path.join(workDir, 'scene.py'), `from manim import *\n\n${script}`)

    jobs.set(jobId, { status: 'rendering' })

    const { success, stderr } = await runManim(workDir, scene)

    if (!success) {
        // TODO: self-correction loop goes here
        throw new Error(`Manim failed: ${stderr}`)
    }

    const outputPath = path.join(workDir, 'output', 'videos', 'scene', '480p15', `${scene}.mp4`)
    await mkdir('./videos', { recursive: true })
    await copyFile(outputPath, `./videos/${jobId}.mp4`)

    jobs.set(jobId, { status: 'done', url: `/videos/${jobId}.mp4`, animName, message: successMessage })
}

async function generateManimCode(prompt) {
    const response = await client.messages.create({
        model: 'claude-sonnet-4-6',
        max_tokens: 4096,
        system: "# Job Overview\nYour job is to assist math teachers by creating explanitory animations using the Manim Python library. You will plan and write a script to demonstrate what the user is requesting.\n\n# Rules and Considerations\n- Do not attempt to solve any complex equations or problems, just visualise what the user is describing.\n- Do not use extensive text and labeling. You are assisting the teacher, not teaching for them.\n- Be mindful of overlapping labels and text.\n- Avoid massive sprawling scripts or very long animations. You are creating a visual aid, not an explainer video.\n\n# Procedure\n1. **Stop and think.** Think briefly about what you are making and if it is achievable with Manim. Think how you will demonstrate what you have been asked.\n2. **Plan.** Think about MObjects and animations. Think in Manim. Identify potential issues. This is where you would tell the user if their request is not possible.\n3. **Write the script.** Write the python script for the animation.\n4. **Write Meta.** Write meta info for the script. More details below.\n5. **Success message.** Write a short success message for the user and a brief summery of what you have created.\n\n# Output Format\nYour output must be given in a specific format as dictated below.\n```\n(1. Thinking)\n(2. Plan)\n<manim_script>\n(3. Script)\n</manim_script>\n<meta>\n(4. Meta)\n</meta>\n<response>\n(5. Success message)\n</response>\n```\n\nor if there is an issue:\n```\n(1. Thinking)\n(2. Plan)\n<response_err>\n(Error message for user)\n</response_err>\n```\n\nResponses should ALWAYS include EITHER\n- `<manim_script>`, `<meta>` and `<response>`\n\nor\n\n- `<response_err>`\n\n# Meta\nThe meta section should always follow this exact format:\n```\nANIM_NAME=\"(Human readable animation name for user)\"\nSCENE=\"(Scene name for `manim render` command)\"\n```\n\n# Info on Script Writing.\n- Scripts will automatically have `from manim import *` added at the top.\n- LaTeX is available.\n- NEVER import libraries or access files on the file system.",
        messages: [{ role: 'user', content: prompt }]
    })
    return parseAiResponse(response.content[0].text)
}

function parseAiResponse(response) {
    const scriptMatch = response.match(/<manim_script>([\s\S]*?)<\/manim_script>/)
    const metaMatch = response.match(/<meta>([\s\S]*?)<\/meta>/)
    const successMatch = response.match(/<response>([\s\S]*?)<\/response>/)
    const errorMatch = response.match(/<response_err>([\s\S]*?)<\/response_err>/)

    if (scriptMatch && metaMatch && successMatch) {
        return {
            script: scriptMatch[1].trim(),
            meta: metaMatch[1].trim(),
            success: successMatch[1].trim()
        }
    } else if (errorMatch) {
        return { error: errorMatch[1].trim() }
    } else {
        throw new Error('Invalid AI response format')
    }
}

function parseMeta(meta) {
    const animNameMatch = meta.match(/ANIM_NAME="([^"]+)"/)
    const sceneMatch = meta.match(/SCENE="([^"]+)"/)

    return {
        animName: animNameMatch ? animNameMatch[1] : null,
        scene: sceneMatch ? sceneMatch[1] : null
    }
}

function runManim(workDir, scene = 'MainScene') {
    return new Promise((resolve) => {
        const proc = spawn('python', [
            '-m', 'manim',
            'render', 'scene.py', scene,
            '--quality', 'l',
            '--disable_caching',
            '--media_dir', './output'
        ], { cwd: workDir })

        let stderr = ''
        proc.stderr.on('data', d => stderr += d.toString())

        proc.on('close', code => {
            resolve({ success: code === 0, stderr })
        })
    })
}

serve({ fetch: app.fetch, port: 3000 })