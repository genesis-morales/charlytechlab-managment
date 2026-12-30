import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToString } from 'react-dom/server'
import { Routes, Route, StaticRouter } from 'react-router-dom'
import { PublicNotFound, publicRouteElements, publicRoutes } from './routes'

export { buildPublicHead, headStart, headEnd } from './seo'
export const paths = Object.keys(publicRoutes)

export function renderPublicPage(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToString(
    <QueryClientProvider client={queryClient}>
      <StaticRouter location={path}>
        <Routes>
          {publicRouteElements()}
          <Route path="*" element={<PublicNotFound />} />
        </Routes>
      </StaticRouter>
    </QueryClientProvider>,
  )
}
