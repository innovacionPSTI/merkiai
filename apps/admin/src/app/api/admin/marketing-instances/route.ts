import { NextRequest } from 'next/server'
import { listHandler, createHandler } from '@/lib/instance-api'

export const GET = () => listHandler('marketing')
export const POST = (req: NextRequest) => createHandler('marketing', req)
