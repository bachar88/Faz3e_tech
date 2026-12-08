import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useMatch, useNavigate } from 'react-router'
import { toast, Toaster } from 'sonner'

import { useMe } from '../api/auth'
import { addMessages } from '../api/chat'
import { MY_ALERTS } from '../api/helper'
import { MY_REQUESTS, PINS, requestKey } from '../api/requests'
import { CATEGORY_LABEL } from '../lib/catalog'
import { formatAbout } from '../lib/format'
import { usePositionReports } from './position'
import { socket, useSocketEvent } from './socket'

export function LiveUpdates() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const me = useMe()
  const openRequest = useMatch('/r/:id')?.params.id ?? null

  useEffect(() => socket.start(), [])
  useEffect(() => socket.onReconnect(() => void queryClient.invalidateQueries({ queryKey: ['messages'] })), [queryClient])
  usePositionReports(me.data?.helper.available === true)

  useSocketEvent('alert.created', ({ alert }) => {
    void queryClient.invalidateQueries({ queryKey: MY_ALERTS })
    const { request } = alert
    const where = [CATEGORY_LABEL[request.category], request.area_label].filter(Boolean).join(', ')
    const distance = alert.distance_km === null ? '' : `, ${formatAbout(alert.distance_km)} from you`
    toast(`New alert: ${request.title}`, {
      id: `alert-${alert.alert_id}`,
      description: `${where}${distance}.`,
      duration: 15_000,
      action: { label: 'Open', onClick: () => navigate(`/r/${request.id}`) },
    })
  })

  useSocketEvent('notice', (event) => {
    for (const queryKey of [MY_ALERTS, MY_REQUESTS, PINS, requestKey(event.request_id)]) {
      void queryClient.invalidateQueries({ queryKey })
    }
    toast(event.message, {
      id: `${event.kind}-${event.request_id}`,
      duration: 15_000,
      action: { label: 'Open', onClick: () => navigate(`/r/${event.request_id}`) },
    })
  })

  useSocketEvent('message.created', ({ request_id, message }) => {
    addMessages(queryClient, request_id, [message])
    if (message.mine || request_id === openRequest) return
    toast(`${message.sender}: ${message.body.length > 90 ? `${message.body.slice(0, 90)}…` : message.body}`, {
      id: `message-${message.id}`,
      duration: 10_000,
      action: { label: 'Open', onClick: () => navigate(`/r/${request_id}`) },
    })
  })

  return <Toaster position="top-center" offset={{ top: 64 }} mobileOffset={{ top: 64 }} closeButton={false} />
}
