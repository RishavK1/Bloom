import Prism from "prismjs";

import {useEffect, useRef} from "react";
import "prismjs/components/prism-javascript";
import "prismjs/components/prism-typescript";
import "prismjs/components/prism-jsx";
import "prismjs/components/prism-tsx";

import "./code-theme.css"; 

interface Props {
    code: string;
    lang: string;
}
export const CodeView = ( {code, lang}: Props )=>{
    const codeRef = useRef<HTMLElement>(null);
    useEffect(()=>{
        if (codeRef.current) Prism.highlightElement(codeRef.current);
    }, [code, lang]);
return(
    <pre className="m-0 min-h-full w-max min-w-full rounded-none border-none bg-transparent p-4 text-xs">
        <code ref={codeRef} className={ `language-${lang}` }>{code}</code>
    </pre>
)
}
