import { Editor } from './editor/components/Editor'
import { ContainerContext } from '@/editor/hooks/useContainer'
import { Container } from '@/lib/di/container'
import { useState } from 'react'
import { EditorLanguageProvider } from '@/editor/EditorLanguage'

import { useEditorGlass } from '@/editor/hooks/useEditorGlass'

function App() {
	useEditorGlass()
	const [container] = useState<Container>(() => new Container())

	return (
		<ContainerContext.Provider value={container}>
			<EditorLanguageProvider>
				<Editor projectId="default-project" />
			</EditorLanguageProvider>
		</ContainerContext.Provider>
	)
}

export default App
