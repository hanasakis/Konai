#!/usr/bin/env node
const { spawn } = require('node:child_process')
const { join } = require('node:path')

const child = spawn(join(__dirname, 'Konai.exe'), process.argv.slice(2), {
  detached: true,
  stdio: 'ignore'
})
child.on('error', error => {
  console.error('Could not open Konai:', error.message)
  process.exitCode = 1
})
child.unref()
