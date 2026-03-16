import path from 'path'
import { spawn } from 'child_process'

spawn('manim', [
    '-ql', 'scene.py', 'MainScene'
], { cwd: '../PythonShite/manimations/TEST_JOB_ID' })