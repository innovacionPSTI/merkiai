import { NextRequest } from 'next/server'
import { listHandler, createHandler } from '@/lib/instance-api'

export const GET = () => listHandler('messaging')
export const POST = (req: NextRequest) => createHandler('messaging', req)
